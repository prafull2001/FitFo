import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { LogDateEditModal } from "../components/LogDateEditModal";
import {
  formatCompletedWorkoutDuration,
  getCompletedWorkoutDurationSeconds,
} from "../lib/fitfo";
import { useScreenTopInset } from "../lib/appInsets";
import { splitMinutesTo12h, minutesFrom12h } from "../lib/scheduleTime";
import { validateLoggedLiftWeight } from "../lib/liftWeightLimits";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type {
  ActiveExercisePreview,
  ActiveSetPreview,
  CompletedWorkoutRecord,
  CompletedWorkoutUpdateRequest,
} from "../types";

interface CompletedWorkoutEditScreenProps {
  isSaving?: boolean;
  onBack: () => void;
  onSave: (patch: CompletedWorkoutUpdateRequest) => Promise<void>;
  themeMode?: ThemeMode;
  workout: CompletedWorkoutRecord;
}

function cloneExercises(exercises: ActiveExercisePreview[]): ActiveExercisePreview[] {
  return exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map((set) => ({ ...set })),
  }));
}

function parseDurationMinutes(workout: CompletedWorkoutRecord): string {
  const seconds = getCompletedWorkoutDurationSeconds(workout);
  if (seconds == null) {
    return "45";
  }
  return String(Math.max(1, Math.round(seconds / 60)));
}

function parseStartMinutes(workout: CompletedWorkoutRecord): {
  hour12: number;
  minute: number;
  period: "AM" | "PM";
} {
  const source = workout.started_at ?? workout.completed_at;
  const parsed = new Date(source);
  if (Number.isNaN(parsed.getTime())) {
    return { hour12: 7, minute: 0, period: "AM" };
  }
  const minutes = parsed.getHours() * 60 + parsed.getMinutes();
  return splitMinutesTo12h(minutes);
}

function buildStartedAtIso(
  completedAt: string,
  hour12: number,
  minute: number,
  period: "AM" | "PM",
): string {
  const completed = new Date(completedAt);
  const minutes = minutesFrom12h(hour12, minute, period);
  const started = new Date(completed);
  started.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return started.toISOString();
}

function buildCompletedAtFromDuration(startedAt: string, durationMinutes: number): string {
  const started = new Date(startedAt);
  return new Date(started.getTime() + durationMinutes * 60 * 1000).toISOString();
}

function NumberField({
  label,
  onChange,
  theme,
  value,
  flex,
}: {
  label: string;
  onChange: (value: string) => void;
  theme: ReturnType<typeof getTheme>;
  value: string;
  flex?: number;
}) {
  const styles = fieldStyles(theme);
  return (
    <View style={[styles.wrap, flex != null ? { flex } : null]}>
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
      <TextInput
        keyboardType="number-pad"
        onChangeText={onChange}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

export function CompletedWorkoutEditScreen({
  isSaving = false,
  onBack,
  onSave,
  themeMode = "dark",
  workout,
}: CompletedWorkoutEditScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const topInset = useScreenTopInset(8);
  const initialStart = useMemo(() => parseStartMinutes(workout), [workout]);

  const [title, setTitle] = useState(workout.title);
  const [notes, setNotes] = useState(workout.notes ?? "");
  const [durationMinutes, setDurationMinutes] = useState(parseDurationMinutes(workout));
  const [startHour, setStartHour] = useState(String(initialStart.hour12));
  const [startMinute, setStartMinute] = useState(String(initialStart.minute).padStart(2, "0"));
  const [startPeriod, setStartPeriod] = useState<"AM" | "PM">(initialStart.period);
  const [exercises, setExercises] = useState(() => cloneExercises(workout.exercises));
  const [isDateEditorVisible, setIsDateEditorVisible] = useState(false);
  const [completedAt, setCompletedAt] = useState(workout.completed_at);

  const updateSet = (
    exerciseIndex: number,
    setIndex: number,
    patch: Partial<ActiveSetPreview>,
  ) => {
    setExercises((current) =>
      current.map((exercise, index) =>
        index !== exerciseIndex
          ? exercise
          : {
              ...exercise,
              sets: exercise.sets.map((set, setIdx) =>
                setIdx !== setIndex ? set : { ...set, ...patch, completed: true },
              ),
            },
      ),
    );
  };

  const updateExerciseName = (exerciseIndex: number, name: string) => {
    setExercises((current) =>
      current.map((exercise, index) =>
        index !== exerciseIndex ? exercise : { ...exercise, name },
      ),
    );
  };

  const addSet = (exerciseIndex: number) => {
    setExercises((current) =>
      current.map((exercise, index) => {
        if (index !== exerciseIndex) {
          return exercise;
        }
        const lastSet = exercise.sets[exercise.sets.length - 1];
        const nextSet: ActiveSetPreview = {
          id: `${exercise.id}-set-${exercise.sets.length + 1}-${Date.now()}`,
          label: `Set ${exercise.sets.length + 1}`,
          targetReps: lastSet?.targetReps ?? null,
          targetDurationSec: lastSet?.targetDurationSec ?? null,
          loggedWeight: lastSet?.loggedWeight ?? "",
          loggedReps: lastSet?.loggedReps ?? "",
          completed: true,
          weightUnit: lastSet?.weightUnit ?? "lb",
        };
        return { ...exercise, sets: [...exercise.sets, nextSet] };
      }),
    );
  };

  const removeSet = (exerciseIndex: number, setIndex: number) => {
    setExercises((current) =>
      current.map((exercise, index) =>
        index !== exerciseIndex
          ? exercise
          : {
              ...exercise,
              sets: exercise.sets.filter((_, setIdx) => setIdx !== setIndex),
            },
      ),
    );
  };

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      Alert.alert("Title required", "Give this workout a name before saving.");
      return;
    }

    const parsedDuration = Number.parseInt(durationMinutes, 10);
    if (!Number.isFinite(parsedDuration) || parsedDuration <= 0) {
      Alert.alert("Invalid duration", "Enter workout duration in minutes.");
      return;
    }

    const parsedHour = Number.parseInt(startHour, 10);
    const parsedMinute = Number.parseInt(startMinute, 10);
    if (
      !Number.isFinite(parsedHour) ||
      parsedHour < 1 ||
      parsedHour > 12 ||
      !Number.isFinite(parsedMinute) ||
      parsedMinute < 0 ||
      parsedMinute > 59
    ) {
      Alert.alert("Invalid start time", "Check the start time you entered.");
      return;
    }

    const startedAt = buildStartedAtIso(
      completedAt,
      parsedHour,
      parsedMinute,
      startPeriod,
    );
    const nextCompletedAt = buildCompletedAtFromDuration(startedAt, parsedDuration);

    for (const exercise of exercises) {
      for (const set of exercise.sets) {
        if (!set.completed || set.skipped || set.targetDurationSec != null) {
          continue;
        }
        const weightText = String(set.loggedWeight).trim();
        if (!weightText) {
          continue;
        }
        const weightCheck = validateLoggedLiftWeight(
          exercise.name,
          weightText,
          set.weightUnit ?? "lb",
        );
        if (!weightCheck.ok) {
          Alert.alert("Weight too high", weightCheck.message);
          return;
        }
      }
    }

    try {
      await onSave({
        title: trimmedTitle,
        notes: notes.trim() || null,
        started_at: startedAt,
        completed_at: nextCompletedAt,
        exercises: exercises.map((exercise) => ({
          ...exercise,
          sets: exercise.sets.map((set) => ({
            ...set,
            notes: set.notes?.trim() ? set.notes.trim() : null,
          })),
        })),
      });
    } catch (error) {
      Alert.alert(
        "Could not save workout",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    }
  };

  const previewDuration = getCompletedWorkoutDurationSeconds({
    ...workout,
    started_at: workout.started_at,
    completed_at: completedAt,
  });

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: topInset }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.container}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onBack}
            style={({ pressed }) => [styles.headerSide, pressed ? styles.pressed : null]}
          >
            <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
          </Pressable>
          <Text style={styles.headerTitle}>Edit workout</Text>
          <Pressable
            accessibilityLabel="Save workout"
            accessibilityRole="button"
            disabled={isSaving}
            hitSlop={10}
            onPress={() => {
              void handleSave();
            }}
            style={({ pressed }) => [styles.headerSide, pressed ? styles.pressed : null]}
          >
            {isSaving ? (
              <ActivityIndicator color={theme.colors.primary} size="small" />
            ) : (
              <Text style={styles.saveText}>Save</Text>
            )}
          </Pressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Details</Text>
          <View style={styles.card}>
            <Text style={styles.fieldLabel}>Title</Text>
            <TextInput
              maxLength={200}
              onChangeText={setTitle}
              style={styles.textInput}
              value={title}
            />

            <Pressable
              onPress={() => setIsDateEditorVisible(true)}
              style={({ pressed }) => [styles.dateRow, pressed ? styles.pressed : null]}
            >
              <Text style={styles.fieldLabel}>Date</Text>
              <View style={styles.dateValueRow}>
                <Text style={styles.dateValue}>
                  {new Date(completedAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </Text>
                <Ionicons color={theme.colors.textMuted} name="calendar-outline" size={16} />
              </View>
            </Pressable>

            <View style={styles.timeSection}>
              <Text style={styles.fieldLabel}>Start time</Text>
              <View style={styles.timeRow}>
                <NumberField
                  flex={1}
                  label="Hour"
                  onChange={setStartHour}
                  theme={theme}
                  value={startHour}
                />
                <NumberField
                  flex={1}
                  label="Min"
                  onChange={setStartMinute}
                  theme={theme}
                  value={startMinute}
                />
                <View style={[fieldStyles(theme).wrap, { flex: 1 }]}>
                  <Text numberOfLines={1} style={fieldStyles(theme).label}>
                    AM/PM
                  </Text>
                  <Pressable
                    onPress={() =>
                      setStartPeriod((current) => (current === "AM" ? "PM" : "AM"))
                    }
                    style={styles.periodToggle}
                  >
                    <Text style={styles.periodToggleText}>{startPeriod}</Text>
                  </Pressable>
                </View>
              </View>
            </View>

            <View style={styles.durationSection}>
              <Text style={styles.fieldLabel}>Duration (minutes)</Text>
              <TextInput
                keyboardType="number-pad"
                onChangeText={setDurationMinutes}
                style={styles.textInput}
                value={durationMinutes}
              />
              {previewDuration != null ? (
                <Text style={styles.durationHint}>
                  Saved as {formatCompletedWorkoutDuration(previewDuration)}
                </Text>
              ) : null}
            </View>

            <View style={styles.notesSection}>
            <Text style={styles.fieldLabel}>Notes</Text>
            <TextInput
              multiline
              onChangeText={setNotes}
              placeholder="Different gym, equipment change…"
              placeholderTextColor={theme.colors.textMuted}
              style={[styles.textInput, styles.notesInput]}
              value={notes}
            />
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Exercises & sets</Text>
          {exercises.map((exercise, exerciseIndex) => (
            <View key={exercise.id} style={styles.card}>
              <Text style={styles.fieldLabel}>Exercise</Text>
              <TextInput
                onChangeText={(value) => updateExerciseName(exerciseIndex, value)}
                style={styles.textInput}
                value={exercise.name}
              />

              {exercise.sets.map((set, setIndex) => {
                const isTimed = set.targetDurationSec != null;
                return (
                <View key={set.id} style={styles.setBlock}>
                  <View style={styles.setRow}>
                    <Text style={styles.setLabel}>{set.label || `Set ${setIndex + 1}`}</Text>
                    {!isTimed ? (
                      <TextInput
                        keyboardType="decimal-pad"
                        onChangeText={(value) =>
                          updateSet(exerciseIndex, setIndex, { loggedWeight: value })
                        }
                        placeholder="Weight"
                        placeholderTextColor={theme.colors.textMuted}
                        style={styles.setInput}
                        value={set.loggedWeight}
                      />
                    ) : null}
                    <TextInput
                      keyboardType="number-pad"
                      onChangeText={(value) =>
                        updateSet(exerciseIndex, setIndex, { loggedReps: value })
                      }
                      placeholder={isTimed ? "Seconds" : "Reps"}
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.setInput}
                      value={set.loggedReps}
                    />
                    <Pressable
                      accessibilityLabel="Remove set"
                      hitSlop={8}
                      onPress={() => removeSet(exerciseIndex, setIndex)}
                      style={({ pressed }) => [styles.removeSetBtn, pressed ? styles.pressed : null]}
                    >
                      <Ionicons color={theme.colors.error} name="close" size={16} />
                    </Pressable>
                  </View>
                  <TextInput
                    multiline
                    onChangeText={(value) =>
                      updateSet(exerciseIndex, setIndex, {
                        notes: value,
                      })
                    }
                    placeholder="Add a note for this set"
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.textInput, styles.setNoteInput]}
                    value={set.notes ?? ""}
                  />
                </View>
              );
              })}

              <Pressable
                onPress={() => addSet(exerciseIndex)}
                style={({ pressed }) => [styles.addSetBtn, pressed ? styles.pressed : null]}
              >
                <Ionicons color={theme.colors.primary} name="add-circle-outline" size={16} />
                <Text style={styles.addSetText}>Add set</Text>
              </Pressable>
            </View>
          ))}
        </View>
      </ScrollView>

      <LogDateEditModal
        initialCompletedAtIso={completedAt}
        isSaving={isSaving}
        mode="dateOnly"
        onCancel={() => setIsDateEditorVisible(false)}
        onSave={async (result) => {
          setCompletedAt(result.completedAtIso);
          setIsDateEditorVisible(false);
        }}
        themeMode={themeMode}
        visible={isDateEditorVisible}
        workoutTitle={title}
      />
    </>
  );
}

const fieldStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    wrap: {
      gap: 6,
      minWidth: 0,
    },
    label: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.6,
      lineHeight: 12,
      minHeight: 12,
      textTransform: "uppercase",
    },
    input: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      height: 42,
      paddingHorizontal: 10,
      textAlign: "center",
    },
  });

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      backgroundColor: theme.colors.background,
      flex: 1,
    },
    content: {
      gap: 18,
      paddingBottom: 40,
      paddingHorizontal: 20,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    headerSide: {
      alignItems: "center",
      height: 40,
      justifyContent: "center",
      minWidth: 52,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.bold,
      fontSize: 17,
      textAlign: "center",
    },
    saveText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    section: {
      gap: 10,
    },
    sectionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    card: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: theme.radii.large,
      borderWidth: 1,
      gap: 10,
      padding: 14,
      ...theme.shadows.softCard,
    },
    fieldLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
    },
    textInput: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    notesInput: {
      minHeight: 88,
      textAlignVertical: "top",
    },
    dateRow: {
      gap: 6,
    },
    dateValueRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
    },
    dateValue: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
    },
    timeSection: {
      gap: 8,
    },
    timeRow: {
      alignItems: "flex-end",
      flexDirection: "row",
      gap: 8,
    },
    durationSection: {
      gap: 8,
      marginTop: 4,
    },
    notesSection: {
      gap: 8,
      marginTop: 6,
    },
    periodToggle: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      height: 42,
      justifyContent: "center",
    },
    periodToggleText: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    durationHint: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      marginTop: -2,
    },
    setBlock: {
      gap: 8,
    },
    setNoteInput: {
      minHeight: 56,
      textAlignVertical: "top",
    },
    setRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    setLabel: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 12,
      width: 52,
    },
    setInput: {
      backgroundColor: theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 10,
      borderWidth: 1,
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      minHeight: 40,
      paddingHorizontal: 10,
      textAlign: "center",
    },
    removeSetBtn: {
      alignItems: "center",
      height: 32,
      justifyContent: "center",
      width: 32,
    },
    addSetBtn: {
      alignItems: "center",
      alignSelf: "flex-start",
      flexDirection: "row",
      gap: 6,
      paddingVertical: 4,
    },
    addSetText: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
    },
    pressed: {
      opacity: 0.72,
    },
  });
