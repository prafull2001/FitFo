import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import type {
  BodyMeasurementLogPayload,
  BodyProgressGoalRecord,
  BodyProgressMetric,
} from "../../types";
import {
  computeBmi,
  formatBmi,
  formatMetricValue,
} from "../../lib/bodyProgress";
import { getTheme, type ThemeMode } from "../../theme";

interface BodyMeasurementLogSheetProps {
  visible: boolean;
  onDismiss: () => void;
  onSubmit: (payload: BodyMeasurementLogPayload) => Promise<void>;
  isSubmitting?: boolean;
  heightInches?: number | null;
  latestWeightLbs?: number | null;
  latestWaistIn?: number | null;
  goals?: BodyProgressGoalRecord[];
  themeMode?: ThemeMode;
  /** When true, emphasize this as a periodic check-in prompt. */
  isCheckinPrompt?: boolean;
  completedWorkoutCount?: number;
}

const METRICS: BodyProgressMetric[] = ["weight", "waist", "bmi"];

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function BodyMeasurementLogSheet({
  visible,
  onDismiss,
  onSubmit,
  isSubmitting = false,
  heightInches = null,
  latestWeightLbs = null,
  latestWaistIn = null,
  goals = [],
  themeMode = "light",
  isCheckinPrompt = false,
  completedWorkoutCount = 0,
}: BodyMeasurementLogSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);

  const [weightInput, setWeightInput] = useState("");
  const [waistInput, setWaistInput] = useState("");
  const [goalInputs, setGoalInputs] = useState<Record<BodyProgressMetric, string>>({
    weight: "",
    waist: "",
    bmi: "",
  });
  const [error, setError] = useState<string | null>(null);

  const goalMap = useMemo(
    () =>
      Object.fromEntries(goals.map((goal) => [goal.metric, goal])) as Partial<
        Record<BodyProgressMetric, BodyProgressGoalRecord>
      >,
    [goals],
  );

  const previewBmi = useMemo(() => {
    const weight = parseOptionalNumber(weightInput) ?? latestWeightLbs;
    if (!weight || !heightInches) {
      return null;
    }
    return computeBmi(weight, heightInches);
  }, [heightInches, latestWeightLbs, weightInput]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setWeightInput(latestWeightLbs != null ? String(latestWeightLbs) : "");
    setWaistInput(latestWaistIn != null ? String(latestWaistIn) : "");
    setGoalInputs({
      weight: goalMap.weight ? String(goalMap.weight.target_value) : "",
      waist: goalMap.waist ? String(goalMap.waist.target_value) : "",
      bmi: goalMap.bmi ? String(goalMap.bmi.target_value) : "",
    });
    setError(null);
  }, [visible, latestWeightLbs, latestWaistIn, goalMap]);

  const handleSave = async () => {
    const weightLbs = parseOptionalNumber(weightInput);
    const waistIn = parseOptionalNumber(waistInput);
    const goalPayload: Partial<Record<BodyProgressMetric, number | null>> = {};

    for (const metric of METRICS) {
      const raw = goalInputs[metric].trim();
      if (!raw) {
        if (goalMap[metric]) {
          goalPayload[metric] = null;
        }
        continue;
      }
      const value = parseOptionalNumber(raw);
      if (!value) {
        setError(`Enter a valid ${metric} goal.`);
        return;
      }
      goalPayload[metric] = value;
    }

    if (weightLbs == null && waistIn == null && Object.keys(goalPayload).length === 0) {
      setError("Log at least one measurement or update a goal.");
      return;
    }

    setError(null);
    try {
      await onSubmit({
        weightLbs,
        waistIn,
        goals: goalPayload,
      });
      onDismiss();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Unable to save measurements.",
      );
    }
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onDismiss}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Dismiss body measurement sheet"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdropTap}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.eyebrow}>
              {isCheckinPrompt ? "PROGRESS CHECK-IN" : "BODY PROGRESS"}
            </Text>
            <Text style={styles.title}>
              {isCheckinPrompt ? "Quick body check-in" : "Log measurements"}
            </Text>
            <Text style={styles.body}>
              {isCheckinPrompt
                ? `You've logged ${completedWorkoutCount} workouts. Update weight, waist, or BMI so your trends stay accurate.`
                : "Track the metrics you care about. We'll chart them over time and show goal progress."}
            </Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Weight (lbs)</Text>
              <TextInput
                keyboardType="decimal-pad"
                onChangeText={setWeightInput}
                placeholder={latestWeightLbs != null ? String(latestWeightLbs) : "e.g. 180"}
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={weightInput}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Waist (in)</Text>
              <TextInput
                keyboardType="decimal-pad"
                onChangeText={setWaistInput}
                placeholder={latestWaistIn != null ? String(latestWaistIn) : "e.g. 32"}
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
                value={waistInput}
              />
            </View>

            {heightInches ? (
              <View style={styles.bmiPreview}>
                <Ionicons color={theme.colors.primary} name="analytics-outline" size={18} />
                <Text style={styles.bmiPreviewText}>
                  BMI preview: {previewBmi != null ? formatBmi(previewBmi) : "—"}
                </Text>
              </View>
            ) : (
              <Text style={styles.hint}>
                Add height in Settings → Fitness profile to track BMI automatically.
              </Text>
            )}

            <Text style={styles.sectionTitle}>Goals (optional)</Text>
            {METRICS.map((metric) => (
              <View key={metric} style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  {metric === "weight"
                    ? "Target weight (lbs)"
                    : metric === "waist"
                      ? "Target waist (in)"
                      : "Target BMI"}
                </Text>
                <TextInput
                  keyboardType="decimal-pad"
                  onChangeText={(value) =>
                    setGoalInputs((current) => ({ ...current, [metric]: value }))
                  }
                  placeholder={
                    goalMap[metric]
                      ? String(goalMap[metric]!.target_value)
                      : metric === "bmi"
                        ? "e.g. 24"
                        : "Optional"
                  }
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.input}
                  value={goalInputs[metric]}
                />
                {goalMap[metric] ? (
                  <Text style={styles.goalHint}>
                    Current goal: {formatMetricValue(metric, goalMap[metric]!.target_value)}
                  </Text>
                ) : null}
              </View>
            ))}

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable
              accessibilityRole="button"
              disabled={isSubmitting}
              onPress={() => void handleSave()}
              style={({ pressed }) => [
                styles.primaryButton,
                pressed ? styles.primaryButtonPressed : null,
                isSubmitting ? styles.primaryButtonDisabled : null,
              ]}
            >
              <Text style={styles.primaryButtonText}>
                {isSubmitting ? "Saving..." : "Save progress"}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={onDismiss}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed ? styles.secondaryButtonPressed : null,
              ]}
            >
              <Text style={styles.secondaryButtonText}>Not now</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (
  theme: ReturnType<typeof getTheme>,
  bottomInset: number,
) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.55)",
    },
    backdropTap: {
      flex: 1,
    },
    sheet: {
      maxHeight: "88%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingTop: 10,
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 12,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingBottom: Math.max(bottomInset, 20) + 12,
      gap: 12,
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.1,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontWeight: "700",
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      marginBottom: 4,
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontWeight: "700",
      marginTop: 8,
    },
    fieldGroup: {
      gap: 6,
    },
    fieldLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
    },
    input: {
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: theme.colors.textPrimary,
      fontSize: 16,
      backgroundColor: theme.colors.surface,
    },
    bmiPreview: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    bmiPreviewText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontWeight: "600",
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
    goalHint: {
      color: theme.colors.textMuted,
      fontSize: 12,
    },
    error: {
      color: theme.colors.error,
      fontSize: 13,
    },
    primaryButton: {
      marginTop: 8,
      backgroundColor: theme.colors.primary,
      borderRadius: 16,
      paddingVertical: 14,
      alignItems: "center",
    },
    primaryButtonPressed: {
      opacity: 0.9,
    },
    primaryButtonDisabled: {
      opacity: 0.6,
    },
    primaryButtonText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "700",
    },
    secondaryButton: {
      paddingVertical: 12,
      alignItems: "center",
    },
    secondaryButtonPressed: {
      opacity: 0.7,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 15,
      fontWeight: "600",
    },
  });
