import {
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useDeviceInsets } from "../lib/appInsets";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ExerciseThumb } from "./workout/ExerciseThumb";
import {
  PICKER_MUSCLE_FILTERS,
  PICKER_MUSCLE_LABELS,
  browseCatalogExercises,
  catalogExerciseToWorkoutExercise,
  getCatalogExerciseDefaults,
  type CatalogExercise,
  type PickerMuscleFilter,
} from "../lib/exerciseSubstitutions";
import { createUserCustomExercise, listUserCustomExercises } from "../lib/api";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { UserCustomExerciseRecord, WorkoutExercise } from "../types";

interface ExercisePickerSheetProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (exercise: WorkoutExercise) => void;
  excludeNames?: string[];
  themeMode?: ThemeMode;
  accessToken?: string | null;
}

function formatTargetSummary(
  entry: CatalogExercise,
  workingSets: number,
  workingReps: number,
): string {
  const defaults = getCatalogExerciseDefaults(entry);
  if (defaults.durationSec != null) {
    const minutes = Math.round(defaults.durationSec / 60);
    return `${workingSets} ${workingSets === 1 ? "round" : "rounds"} · ${minutes} min`;
  }
  return `${workingSets} ${workingSets === 1 ? "set" : "sets"} × ${workingReps} reps`;
}

export function ExercisePickerSheet({
  visible,
  onClose,
  onSelect,
  excludeNames = [],
  themeMode = "dark",
  accessToken = null,
}: ExercisePickerSheetProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useDeviceInsets();
  const slideAnim = useRef(new Animated.Value(600)).current;

  const [muscleFilter, setMuscleFilter] = useState<PickerMuscleFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedEntry, setSelectedEntry] = useState<CatalogExercise | null>(null);
  const [workingSets, setWorkingSets] = useState(3);
  const [targetReps, setTargetReps] = useState(10);
  const [customExercises, setCustomExercises] = useState<UserCustomExerciseRecord[]>([]);
  const [isSavingCustom, setIsSavingCustom] = useState(false);

  const selectedDefaults = useMemo(
    () => (selectedEntry ? getCatalogExerciseDefaults(selectedEntry) : null),
    [selectedEntry],
  );
  const isDurationExercise = selectedDefaults?.durationSec != null;

  useEffect(() => {
    if (visible) {
      setMuscleFilter("all");
      setQuery("");
      setSelectedEntry(null);
      setWorkingSets(3);
      setTargetReps(10);
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 65,
        friction: 11,
      }).start();
    } else {
      slideAnim.setValue(600);
    }
  }, [visible, slideAnim]);

  useEffect(() => {
    if (!visible || !accessToken?.trim()) {
      setCustomExercises([]);
      return;
    }

    let cancelled = false;
    void listUserCustomExercises(accessToken)
      .then((rows) => {
        if (!cancelled) {
          setCustomExercises(rows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCustomExercises([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, visible]);

  const results = useMemo(
    () =>
      browseCatalogExercises({
        muscleGroup: muscleFilter,
        query,
        excludeNames,
        customExercises,
      }),
    [customExercises, excludeNames, muscleFilter, query],
  );

  const customOnlyResults = useMemo(
    () => results.filter((entry) => entry.isCustom),
    [results],
  );

  const trimmedQuery = query.trim();
  const showCustomAdd =
    trimmedQuery.length > 0 &&
    !results.some((entry) => entry.name.toLowerCase() === trimmedQuery.toLowerCase());

  const handleSelectEntry = (entry: CatalogExercise) => {
    const defaults = getCatalogExerciseDefaults(entry);
    setSelectedEntry(entry);
    setWorkingSets(defaults.sets);
    setTargetReps(defaults.reps ?? 10);
  };

  const handleAddSelected = () => {
    if (!selectedEntry) {
      return;
    }
    onSelect(
      catalogExerciseToWorkoutExercise(selectedEntry, {
        workingSets,
        workingReps: targetReps,
      }),
    );
    onClose();
  };

  const handleAddCustom = () => {
    const trimmed = query.trim();
    if (!trimmed || isSavingCustom) {
      return;
    }

    void (async () => {
      setIsSavingCustom(true);
      try {
        if (accessToken?.trim()) {
          const saved = await createUserCustomExercise(accessToken, { name: trimmed });
          setCustomExercises((current) => {
            const next = current.filter(
              (entry) => entry.id !== saved.id && entry.name.toLowerCase() !== saved.name.toLowerCase(),
            );
            return [...next, saved].sort((left, right) => left.name.localeCompare(right.name));
          });
        }
        onSelect({
          name: trimmed,
          sets: 3,
          reps: 10,
          duration_sec: null,
          rest_sec: 120,
          notes: null,
        });
        onClose();
      } finally {
        setIsSavingCustom(false);
      }
    })();
  };

  const handleBackToList = () => {
    setSelectedEntry(null);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Animated.View
          style={[
            styles.sheet,
            { transform: [{ translateY: slideAnim }] },
            Platform.OS === "android"
              ? { paddingBottom: 34 + insets.bottom }
              : null,
          ]}
        >
          <Pressable onPress={(event) => event.stopPropagation()}>
            <View style={styles.handle} />

            {selectedEntry ? (
              <>
                <View style={styles.sheetHeader}>
                  <Pressable onPress={handleBackToList} hitSlop={8} style={styles.backBtn}>
                    <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={20} />
                  </Pressable>
                  <View style={styles.sheetHeaderText}>
                    <Text style={styles.sheetEyebrow}>ADD EXERCISE</Text>
                    <Text style={styles.sheetTitle} numberOfLines={2}>
                      {selectedEntry.name}
                    </Text>
                  </View>
                  <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                    <Text style={styles.closeBtnText}>✕</Text>
                  </Pressable>
                </View>

                <View style={styles.confirmHero}>
                  <ExerciseThumb
                    exerciseName={selectedEntry.name}
                    index={0}
                    size="large"
                    themeMode={themeMode}
                  />
                  <Text style={styles.confirmMeta}>
                    {formatTargetSummary(selectedEntry, workingSets, targetReps)}
                  </Text>
                  <Text style={styles.confirmHint}>
                    Sets and reps auto-fill when you start the session.
                  </Text>
                </View>

                <View style={styles.stepperRow}>
                  <Text style={styles.stepperLabel}>Working sets</Text>
                  <View style={styles.stepperControls}>
                    <Pressable
                      accessibilityLabel="Decrease sets"
                      disabled={workingSets <= 1}
                      onPress={() => setWorkingSets((current) => Math.max(1, current - 1))}
                      style={[
                        styles.stepperButton,
                        workingSets <= 1 ? styles.stepperButtonDisabled : null,
                      ]}
                    >
                      <Ionicons color={theme.colors.textPrimary} name="remove" size={18} />
                    </Pressable>
                    <Text style={styles.stepperValue}>{workingSets}</Text>
                    <Pressable
                      accessibilityLabel="Increase sets"
                      disabled={workingSets >= 10}
                      onPress={() => setWorkingSets((current) => Math.min(10, current + 1))}
                      style={[
                        styles.stepperButton,
                        workingSets >= 10 ? styles.stepperButtonDisabled : null,
                      ]}
                    >
                      <Ionicons color={theme.colors.textPrimary} name="add" size={18} />
                    </Pressable>
                  </View>
                </View>

                {!isDurationExercise ? (
                  <View style={styles.stepperRow}>
                    <Text style={styles.stepperLabel}>Reps per set</Text>
                    <View style={styles.stepperControls}>
                      <Pressable
                        accessibilityLabel="Decrease reps"
                        disabled={targetReps <= 1}
                        onPress={() => setTargetReps((current) => Math.max(1, current - 1))}
                        style={[
                          styles.stepperButton,
                          targetReps <= 1 ? styles.stepperButtonDisabled : null,
                        ]}
                      >
                        <Ionicons color={theme.colors.textPrimary} name="remove" size={18} />
                      </Pressable>
                      <Text style={styles.stepperValue}>{targetReps}</Text>
                      <Pressable
                        accessibilityLabel="Increase reps"
                        disabled={targetReps >= 50}
                        onPress={() => setTargetReps((current) => Math.min(50, current + 1))}
                        style={[
                          styles.stepperButton,
                          targetReps >= 50 ? styles.stepperButtonDisabled : null,
                        ]}
                      >
                        <Ionicons color={theme.colors.textPrimary} name="add" size={18} />
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                <Pressable onPress={handleAddSelected} style={styles.primaryButton}>
                  <Text style={styles.primaryButtonText}>Add to workout</Text>
                  <Ionicons color={theme.colors.surface} name="arrow-forward" size={16} />
                </Pressable>
              </>
            ) : (
              <>
                <View style={styles.sheetHeader}>
                  <View style={styles.sheetHeaderText}>
                    <Text style={styles.sheetEyebrow}>EXERCISE LIBRARY</Text>
                    <Text style={styles.sheetTitle}>Browse by muscle group</Text>
                    <Text style={styles.sheetHint}>
                      Pick from our list, your saved exercises, or add your own.
                    </Text>
                  </View>
                  <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                    <Text style={styles.closeBtnText}>✕</Text>
                  </Pressable>
                </View>

                <ScrollView
                  horizontal
                  contentContainerStyle={styles.chipRow}
                  showsHorizontalScrollIndicator={false}
                >
                  {PICKER_MUSCLE_FILTERS.map((filter) => {
                    const active = muscleFilter === filter;
                    return (
                      <Pressable
                        key={filter}
                        onPress={() => setMuscleFilter(filter)}
                        style={[styles.chip, active ? styles.chipActive : null]}
                      >
                        <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                          {PICKER_MUSCLE_LABELS[filter]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View style={styles.searchRow}>
                  <Ionicons color={theme.colors.textMuted} name="search" size={16} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Search or type a custom exercise"
                    placeholderTextColor={theme.colors.textMuted}
                    style={styles.searchInput}
                    returnKeyType="search"
                  />
                  {trimmedQuery ? (
                    <Pressable
                      onPress={handleAddCustom}
                      disabled={isSavingCustom}
                      style={styles.useCustomBtn}
                      hitSlop={6}
                    >
                      <Text style={styles.useCustomBtnText}>
                        {isSavingCustom ? "Saving…" : "Add custom"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <ScrollView
                  style={styles.listScroll}
                  contentContainerStyle={styles.list}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {showCustomAdd ? (
                    <Pressable
                      onPress={handleAddCustom}
                      disabled={isSavingCustom}
                      style={styles.customAddRow}
                    >
                      <Ionicons color={theme.colors.primary} name="add-circle-outline" size={20} />
                      <View style={styles.optionCopy}>
                        <Text style={styles.customAddTitle}>
                          Add "{trimmedQuery}" as custom exercise
                        </Text>
                        <Text style={styles.customAddHint}>
                          Saved to your account when signed in
                        </Text>
                      </View>
                      <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
                    </Pressable>
                  ) : null}
                  {results.length === 0 && !showCustomAdd ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyTitle}>No matches</Text>
                      <Text style={styles.emptyBody}>
                        Try another muscle group or type a custom name and tap Add custom.
                      </Text>
                    </View>
                  ) : (
                    <>
                      {!query.trim() && customOnlyResults.length > 0 ? (
                        <Text style={styles.sectionLabel}>Your exercises</Text>
                      ) : null}
                      {results.map((entry) => {
                      const defaults = getCatalogExerciseDefaults(entry);
                      return (
                        <Pressable
                          key={entry.id}
                          onPress={() => handleSelectEntry(entry)}
                          style={styles.optionRow}
                        >
                          <ExerciseThumb
                            exerciseName={entry.name}
                            index={0}
                            size="compact"
                            themeMode={themeMode}
                          />
                          <View style={styles.optionCopy}>
                            <Text style={styles.optionName}>{entry.name}</Text>
                            <Text style={styles.optionReason} numberOfLines={1}>
                              {entry.isCustom ? "Saved to your account · " : ""}
                              {PICKER_MUSCLE_LABELS[entry.pickerGroup]} ·{" "}
                              {defaults.sets} sets · {entry.movement}
                            </Text>
                          </View>
                          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
                        </Pressable>
                      );
                    })}
                    </>
                  )}
                </ScrollView>
              </>
            )}
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: theme.colors.overlay,
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      borderBottomWidth: 0,
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 34,
      maxHeight: "90%",
    },
    handle: {
      width: 38,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceStrong,
      alignSelf: "center",
      marginBottom: 14,
    },
    sheetHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 12,
      marginBottom: 14,
    },
    sheetHeaderText: {
      flex: 1,
      minWidth: 0,
    },
    sheetEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.4,
      color: theme.colors.primary,
    },
    sheetTitle: {
      fontFamily: F.bold,
      fontSize: 20,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
      marginTop: 2,
    },
    sheetHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.textMuted,
      marginTop: 4,
    },
    backBtn: {
      width: 32,
      height: 32,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    closeBtnText: {
      fontSize: 14,
      color: theme.colors.textMuted,
    },
    chipRow: {
      gap: 8,
      paddingBottom: 12,
    },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    chipActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    chipText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    chipTextActive: {
      color: theme.colors.surface,
    },
    searchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      marginBottom: 12,
    },
    searchInput: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      color: theme.colors.textPrimary,
      padding: 0,
    },
    useCustomBtn: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    useCustomBtnText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: theme.colors.surface,
    },
    customAddRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      marginBottom: 8,
    },
    customAddTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    customAddHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.textMuted,
    },
    listScroll: {
      maxHeight: 360,
    },
    list: {
      gap: 8,
      paddingBottom: 8,
    },
    sectionLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      color: theme.colors.primary,
      paddingHorizontal: 4,
      paddingBottom: 2,
    },
    optionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    optionCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    optionName: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    optionReason: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.textMuted,
    },
    emptyState: {
      paddingVertical: 24,
      paddingHorizontal: 12,
      alignItems: "center",
      gap: 6,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    emptyBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
      textAlign: "center",
    },
    confirmHero: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      marginBottom: 8,
    },
    confirmMeta: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.textPrimary,
    },
    confirmHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: theme.colors.textMuted,
      textAlign: "center",
      paddingHorizontal: 12,
    },
    stepperRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 4,
      marginBottom: 12,
    },
    stepperLabel: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    stepperControls: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    stepperButton: {
      width: 36,
      height: 36,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    stepperButtonDisabled: {
      opacity: 0.4,
    },
    stepperValue: {
      minWidth: 24,
      textAlign: "center",
      fontFamily: F.bold,
      fontSize: 20,
      color: theme.colors.textPrimary,
    },
    primaryButton: {
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 4,
      ...theme.shadows.primary,
    },
    primaryButtonText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.surface,
    },
  });
