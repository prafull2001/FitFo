import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { ExerciseThumb } from "./workout/ExerciseThumb";
import {
  PICKER_MUSCLE_FILTERS,
  PICKER_MUSCLE_GROUPS,
  PICKER_MUSCLE_LABELS,
  browseCatalogExercises,
  catalogExerciseToWorkoutExercise,
  getCatalogExerciseById,
  getCatalogExerciseDefaults,
  type CatalogExercise,
  type PickerMuscleFilter,
  type PickerMuscleGroup,
} from "../lib/exerciseSubstitutions";
import {
  AUTO_PICK_SCAN_CONFIDENCE,
  scanExerciseMachine,
  type ExerciseMachineScanCandidate,
} from "../lib/exerciseMachineScan";
import { ExerciseMachineScanModal } from "./ExerciseMachineScanModal";
import { pickExerciseMachinePhotoFromCamera } from "../lib/pickExerciseMachinePhoto";
import {
  deleteLocalCustomExercise,
  listLocalCustomExercises,
  saveLocalCustomExercise,
  type LocalCustomExerciseRecord,
} from "../lib/localCustomExercises";
import { createCustomWorkoutExercise } from "../lib/customExercise";
import {
  canCreateCustomExercise,
  remainingCustomExerciseSlots,
} from "../lib/freemium";
import { useEntitlements } from "../context/EntitlementsContext";
import { F } from "../lib/fonts";
import { getTheme, type ThemeMode } from "../theme";
import type { WorkoutExercise } from "../types";

interface ExercisePickerSheetProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (exercise: WorkoutExercise) => void;
  /**
   * When provided, the browse list becomes multi-select: the user can tap
   * several exercises and add them all at once. Falls back to the single
   * per-exercise flow when omitted.
   */
  onSelectMany?: (exercises: WorkoutExercise[]) => void;
  excludeNames?: string[];
  themeMode?: ThemeMode;
  userId?: string | null;
  accessToken?: string | null;
}

type SheetMode = "browse" | "detail" | "custom";

const SHEET_MAX_HEIGHT = Math.round(Dimensions.get("window").height * 0.86);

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
  onSelectMany,
  excludeNames = [],
  themeMode = "dark",
  userId = null,
  accessToken = null,
}: ExercisePickerSheetProps) {
  const multiSelect = typeof onSelectMany === "function";
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useScreenInsets();
  const slideAnim = useRef(new Animated.Value(600)).current;
  const { isPro, promptUpgrade } = useEntitlements();

  const [sheetMode, setSheetMode] = useState<SheetMode>("browse");
  const [muscleFilter, setMuscleFilter] = useState<PickerMuscleFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedEntry, setSelectedEntry] = useState<CatalogExercise | null>(null);
  const [selectedEntries, setSelectedEntries] = useState<CatalogExercise[]>([]);
  const [workingSets, setWorkingSets] = useState(3);
  const [targetReps, setTargetReps] = useState(10);
  const [customName, setCustomName] = useState("");
  const [customMuscleGroup, setCustomMuscleGroup] = useState<PickerMuscleGroup | null>(
    null,
  );
  const [customExercises, setCustomExercises] = useState<LocalCustomExerciseRecord[]>([]);
  const [isSavingCustom, setIsSavingCustom] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanLabel, setScanLabel] = useState<string | null>(null);
  const [scanCandidates, setScanCandidates] = useState<ExerciseMachineScanCandidate[]>(
    [],
  );
  const [scanModalVisible, setScanModalVisible] = useState(false);
  const scanAbortRef = useRef<AbortController | null>(null);

  const selectedDefaults = useMemo(
    () => (selectedEntry ? getCatalogExerciseDefaults(selectedEntry) : null),
    [selectedEntry],
  );
  const isDurationExercise = selectedDefaults?.durationSec != null;
  const trimmedCustomName = customName.trim();
  const canSaveCustom =
    trimmedCustomName.length > 0 && customMuscleGroup != null && !isSavingCustom;
  const canCreateMoreCustom = canCreateCustomExercise(customExercises.length, isPro);
  const remainingCustomSlots = remainingCustomExerciseSlots({
    count: customExercises.length,
    isPro,
  });
  const customCreateHint = isPro
    ? "Create your own movement"
    : canCreateMoreCustom
      ? `${remainingCustomSlots} free custom ${
          remainingCustomSlots === 1 ? "exercise" : "exercises"
        } left`
      : "Upgrade for unlimited custom exercises";

  useEffect(() => {
    if (visible) {
      setSheetMode("browse");
      setMuscleFilter("all");
      setQuery("");
      setSelectedEntry(null);
      setSelectedEntries([]);
      setWorkingSets(3);
      setTargetReps(10);
      setCustomName("");
      setCustomMuscleGroup(null);
      setIsScanning(false);
      setScanError(null);
      setScanLabel(null);
      setScanCandidates([]);
      setScanModalVisible(false);
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 65,
        friction: 11,
      }).start();
    } else {
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      slideAnim.setValue(600);
    }
  }, [visible, slideAnim]);

  useEffect(() => {
    if (!visible) {
      setCustomExercises([]);
      return;
    }

    let cancelled = false;
    void listLocalCustomExercises(userId)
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
  }, [userId, visible]);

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

  const catalogResults = useMemo(
    () => results.filter((entry) => !entry.isCustom),
    [results],
  );

  const selectedIds = useMemo(
    () => new Set(selectedEntries.map((entry) => entry.id)),
    [selectedEntries],
  );

  const toggleSelectEntry = (entry: CatalogExercise) => {
    setSelectedEntries((current) =>
      current.some((item) => item.id === entry.id)
        ? current.filter((item) => item.id !== entry.id)
        : [...current, entry],
    );
  };

  const handleSaveSelected = () => {
    if (!selectedEntries.length) {
      return;
    }
    const exercises = selectedEntries.map((entry) => {
      const defaults = getCatalogExerciseDefaults(entry);
      return catalogExerciseToWorkoutExercise(entry, {
        workingSets: defaults.sets,
        workingReps: defaults.reps ?? 10,
      });
    });
    onSelectMany?.(exercises);
    onClose();
  };

  const handleSelectEntry = (entry: CatalogExercise) => {
    if (multiSelect) {
      toggleSelectEntry(entry);
      return;
    }
    const defaults = getCatalogExerciseDefaults(entry);
    setSelectedEntry(entry);
    setWorkingSets(defaults.sets);
    setTargetReps(defaults.reps ?? 10);
    setSheetMode("detail");
  };

  const handleSelectScanCandidate = (candidate: ExerciseMachineScanCandidate) => {
    const entry = getCatalogExerciseById(candidate.exercise_id);
    if (!entry) {
      setScanError("Couldn't load that exercise. Try searching instead.");
      return;
    }
    handleSelectEntry(entry);
  };

  const handleScanMachine = () => {
    if (!isPro) {
      promptUpgrade("machine_scan");
      return;
    }
    if (!accessToken?.trim()) {
      setScanError("Sign in to scan equipment.");
      return;
    }
    if (isScanning) {
      return;
    }

    setScanModalVisible(true);
  };

  const handleCancelScan = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setIsScanning(false);
  };

  const handleTakeScanPhoto = () => {
    setScanModalVisible(false);

    void (async () => {
      const photo = await pickExerciseMachinePhotoFromCamera();
      if (!photo) {
        return;
      }

      scanAbortRef.current?.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      setIsScanning(true);
      setScanError(null);
      setScanLabel(null);
      setScanCandidates([]);

      try {
        const result = await scanExerciseMachine(accessToken!, photo, {
          signal: controller.signal,
        });
        setScanCandidates(result.candidates);
        setScanLabel(result.equipment_label);

        const top = result.candidates[0];
        if (top && top.confidence >= AUTO_PICK_SCAN_CONFIDENCE) {
          handleSelectScanCandidate(top);
          return;
        }
        if (top) {
          setQuery(top.name);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setScanError(
          error instanceof Error
            ? error.message
            : "Couldn't identify that machine. Try another angle.",
        );
      } finally {
        if (scanAbortRef.current === controller) {
          scanAbortRef.current = null;
        }
        if (!controller.signal.aborted) {
          setIsScanning(false);
        }
      }
    })();
  };

  // Camera-only; alias avoids stale HMR bundles referencing the old handler name.
  const handleScanSource = handleTakeScanPhoto;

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

  const handleOpenCustomCreate = () => {
    if (!canCreateMoreCustom) {
      promptUpgrade("custom_exercise");
      return;
    }
    setCustomName(query.trim());
    setCustomMuscleGroup(muscleFilter === "all" ? null : muscleFilter);
    setWorkingSets(3);
    setTargetReps(10);
    setSheetMode("custom");
  };

  const handleAddCustom = () => {
    if (!canSaveCustom || !customMuscleGroup) {
      return;
    }

    const isExistingCustom = customExercises.some(
      (row) =>
        row.name.toLowerCase() === trimmedCustomName.toLowerCase() &&
        (row.muscle_group ?? "") === (customMuscleGroup ?? ""),
    );
    if (!isExistingCustom && !canCreateMoreCustom) {
      promptUpgrade("custom_exercise");
      return;
    }

    void (async () => {
      setIsSavingCustom(true);
      try {
        const saved = await saveLocalCustomExercise(userId, {
          name: trimmedCustomName,
          muscle_group: customMuscleGroup,
        });
        setCustomExercises((current) => {
          const next = current.filter(
            (entry) =>
              entry.id !== saved.id &&
              entry.name.toLowerCase() !== saved.name.toLowerCase(),
          );
          return [...next, saved];
        });
        onSelect(
          createCustomWorkoutExercise({
            name: trimmedCustomName,
            muscleGroup: customMuscleGroup,
            workingSets,
            workingReps: targetReps,
          }),
        );
        onClose();
      } finally {
        setIsSavingCustom(false);
      }
    })();
  };

  const handleBackToList = () => {
    setSelectedEntry(null);
    setSheetMode("browse");
  };

  const handleBackFromCustom = () => {
    setSheetMode("browse");
  };

  const handleDeleteCustom = (entry: CatalogExercise) => {
    const customId = entry.id.startsWith("custom:")
      ? entry.id.slice("custom:".length)
      : "";
    if (!customId) {
      return;
    }

    void deleteLocalCustomExercise(userId, customId).then((removed) => {
      if (removed) {
        setCustomExercises((current) =>
          current.filter((row) => row.id !== customId),
        );
      }
    });
  };

  const renderExerciseRow = (entry: CatalogExercise) => {
    const defaults = getCatalogExerciseDefaults(entry);
    const isSelected = multiSelect && selectedIds.has(entry.id);
    const row = (
      <Pressable
        onPress={() => handleSelectEntry(entry)}
        style={[
          styles.optionRow,
          entry.isCustom ? styles.customOptionRow : null,
          isSelected ? styles.optionRowSelected : null,
        ]}
      >
        <ExerciseThumb
          exerciseName={entry.name}
          index={0}
          size="compact"
          themeMode={themeMode}
        />
        <View style={styles.optionCopy}>
          <Text style={styles.optionName}>{entry.name}</Text>
          <Text numberOfLines={1} style={styles.optionReason}>
            {entry.isCustom ? "Saved on this device · " : ""}
            {PICKER_MUSCLE_LABELS[entry.pickerGroup]} · {defaults.sets} sets ·{" "}
            {entry.movement}
          </Text>
        </View>
        {multiSelect ? (
          <Ionicons
            color={isSelected ? theme.colors.primary : theme.colors.textMuted}
            name={isSelected ? "checkmark-circle" : "ellipse-outline"}
            size={24}
          />
        ) : !entry.isCustom ? (
          <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
        ) : null}
      </Pressable>
    );

    if (!entry.isCustom) {
      return row;
    }

    return (
      <View key={entry.id} style={styles.customRowWrap}>
        {row}
        <Pressable
          accessibilityLabel={`Remove ${entry.name} from saved exercises`}
          hitSlop={8}
          onPress={() => handleDeleteCustom(entry)}
          style={styles.customDeleteBtn}
        >
          <Ionicons color={theme.colors.textMuted} name="close" size={16} />
        </Pressable>
      </View>
    );
  };

  const renderSteppers = () => (
    <>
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
    </>
  );

  return (
    <FitFoModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <View style={styles.backdrop}>
          <Pressable accessibilityLabel="Close exercise picker" onPress={onClose} style={styles.backdropPress} />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            style={styles.sheetKeyboardWrap}
          >
            <Animated.View
              style={[
                styles.sheet,
                sheetMode === "browse" ? styles.sheetBrowse : null,
                { transform: [{ translateY: slideAnim }] },
                Platform.OS === "android"
                  ? { paddingBottom: 34 + insets.bottom }
                  : null,
              ]}
            >
              <Pressable
                onPress={(event) => event.stopPropagation()}
                style={sheetMode === "browse" ? styles.sheetBodyPressable : undefined}
              >
            <View style={styles.handle} />

            {sheetMode === "detail" && selectedEntry ? (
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
            ) : sheetMode === "custom" ? (
              <>
                <View style={styles.sheetHeader}>
                  <Pressable onPress={handleBackFromCustom} hitSlop={8} style={styles.backBtn}>
                    <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={20} />
                  </Pressable>
                  <View style={styles.sheetHeaderText}>
                    <Text style={styles.sheetEyebrow}>CUSTOM EXERCISE</Text>
                    <Text style={styles.sheetTitle}>Add your own</Text>
                    <Text style={styles.sheetHint}>
                      Name the movement and tag the muscles it targets.
                    </Text>
                  </View>
                  <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                    <Text style={styles.closeBtnText}>✕</Text>
                  </Pressable>
                </View>

                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>Exercise name</Text>
                  <View style={styles.searchRow}>
                    <TextInput
                      autoFocus
                      onChangeText={setCustomName}
                      placeholder="e.g. Plate-loaded hack squat"
                      placeholderTextColor={theme.colors.textMuted}
                      style={styles.searchInput}
                      value={customName}
                    />
                  </View>
                </View>

                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>Target muscle</Text>
                  <ScrollView
                    horizontal
                    contentContainerStyle={styles.chipRow}
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipScroll}
                  >
                    {PICKER_MUSCLE_GROUPS.map((group) => {
                      const active = customMuscleGroup === group;
                      return (
                        <Pressable
                          key={group}
                          onPress={() => setCustomMuscleGroup(group)}
                          style={[styles.chip, active ? styles.chipActive : null]}
                        >
                          <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>
                            {PICKER_MUSCLE_LABELS[group]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>

                {renderSteppers()}

                <Pressable
                  disabled={!canSaveCustom}
                  onPress={handleAddCustom}
                  style={[
                    styles.primaryButton,
                    !canSaveCustom ? styles.primaryButtonDisabled : null,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>
                    {isSavingCustom ? "Saving…" : "Add to workout"}
                  </Text>
                  <Ionicons color={theme.colors.surface} name="arrow-forward" size={16} />
                </Pressable>
              </>
            ) : (
              <View style={styles.browseContent}>
                <View style={styles.sheetHeader}>
                  <View style={styles.sheetHeaderText}>
                    <Text style={styles.sheetEyebrow}>EXERCISE LIBRARY</Text>
                    <Text style={styles.sheetTitle}>Browse by muscle group</Text>
                    <Text style={styles.sheetHint}>
                      {multiSelect
                        ? "Tap as many as you want, then add them all."
                        : "Pick from our list, your saved exercises, or add your own."}
                    </Text>
                  </View>
                  <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                    <Text style={styles.closeBtnText}>✕</Text>
                  </Pressable>
                </View>

                <ScrollView
                  horizontal
                  contentContainerStyle={styles.chipRow}
                  keyboardShouldPersistTaps="handled"
                  showsHorizontalScrollIndicator={false}
                  style={styles.chipScroll}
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
                    onChangeText={setQuery}
                    placeholder="Search exercises"
                    placeholderTextColor={theme.colors.textMuted}
                    returnKeyType="search"
                    style={styles.searchInput}
                    value={query}
                  />
                  <Pressable
                    accessibilityHint={
                      isPro
                        ? "Take a photo of the machine to identify the exercise"
                        : "Fitfo Pro feature"
                    }
                    accessibilityLabel="Scan machine"
                    disabled={isScanning}
                    hitSlop={8}
                    onPress={handleScanMachine}
                    style={({ pressed }) => [
                      styles.scanButton,
                      pressed ? styles.scanButtonPressed : null,
                      isScanning ? styles.scanButtonDisabled : null,
                    ]}
                  >
                    {isScanning ? (
                      <ActivityIndicator color={theme.colors.primary} size="small" />
                    ) : (
                      <>
                        <Ionicons color={theme.colors.primary} name="camera-outline" size={18} />
                        {!isPro ? (
                          <Ionicons color={theme.colors.primary} name="lock-closed" size={11} />
                        ) : null}
                      </>
                    )}
                  </Pressable>
                </View>

                {isScanning ? (
                  <View style={styles.scanStatusRow}>
                    <ActivityIndicator color={theme.colors.primaryBright} size="small" />
                    <Text style={styles.scanStatusText}>Identifying…</Text>
                    <Pressable
                      accessibilityLabel="Cancel machine scan"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={handleCancelScan}
                      style={({ pressed }) => [
                        styles.scanCancelBtn,
                        pressed ? styles.scanCancelBtnPressed : null,
                      ]}
                    >
                      <Text style={styles.scanCancelText}>Cancel</Text>
                    </Pressable>
                  </View>
                ) : null}

                {scanError ? (
                  <Text style={styles.scanErrorText}>{scanError}</Text>
                ) : null}

                {scanCandidates.length > 0 && !isScanning ? (
                  <View style={styles.scanResultsBlock}>
                    <Text style={styles.scanResultsLabel}>
                      {scanLabel ? `Looks like ${scanLabel}` : "Matches from your photo"}
                    </Text>
                    <ScrollView
                      horizontal
                      contentContainerStyle={styles.scanChipRow}
                      showsHorizontalScrollIndicator={false}
                    >
                      {scanCandidates.map((candidate) => (
                        <Pressable
                          key={candidate.exercise_id}
                          onPress={() => handleSelectScanCandidate(candidate)}
                          style={styles.scanChip}
                        >
                          <Text style={styles.scanChipText}>{candidate.name}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                ) : null}

                <Pressable
                  onPress={handleOpenCustomCreate}
                  style={styles.addCustomSticky}
                >
                  <Ionicons color={theme.colors.primary} name="add-circle-outline" size={20} />
                  <View style={styles.optionCopy}>
                    <Text style={styles.addCustomFooterTitle}>Add custom exercise</Text>
                    <Text style={styles.addCustomFooterHint}>{customCreateHint}</Text>
                  </View>
                  {!isPro && !canCreateMoreCustom ? (
                    <Ionicons color={theme.colors.primary} name="lock-closed" size={14} />
                  ) : (
                    <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
                  )}
                </Pressable>

                <ScrollView
                  contentContainerStyle={styles.list}
                  keyboardDismissMode="on-drag"
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  style={styles.listScroll}
                >
                  {results.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyTitle}>No matches</Text>
                      <Text style={styles.emptyBody}>
                        Try another muscle group or create your own above.
                      </Text>
                    </View>
                  ) : (
                    <>
                      {catalogResults.map((entry) => (
                        <View key={entry.id}>{renderExerciseRow(entry)}</View>
                      ))}
                      {customOnlyResults.length > 0 ? (
                        <>
                          <Text style={styles.sectionLabel}>Your exercises</Text>
                          {customOnlyResults.map((entry) => renderExerciseRow(entry))}
                        </>
                      ) : null}
                    </>
                  )}
                </ScrollView>

                {multiSelect ? (
                  <Pressable
                    disabled={selectedEntries.length === 0}
                    onPress={handleSaveSelected}
                    style={[
                      styles.primaryButton,
                      selectedEntries.length === 0 ? styles.primaryButtonDisabled : null,
                    ]}
                  >
                    <Text style={styles.primaryButtonText}>
                      {selectedEntries.length === 0
                        ? "Select exercises"
                        : `Add ${selectedEntries.length} exercise${
                            selectedEntries.length === 1 ? "" : "s"
                          }`}
                    </Text>
                    {selectedEntries.length > 0 ? (
                      <Ionicons color={theme.colors.surface} name="arrow-forward" size={16} />
                    ) : null}
                  </Pressable>
                ) : null}
              </View>
            )}
              </Pressable>
            </Animated.View>
          </KeyboardAvoidingView>
        </View>

      <ExerciseMachineScanModal
        embedded
        onClose={() => setScanModalVisible(false)}
        onTakePhoto={handleTakeScanPhoto}
        onSelectSource={handleScanSource}
        themeMode={themeMode}
        visible={scanModalVisible}
      />
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    modalRoot: {
      flex: 1,
    },
    backdrop: {
      flex: 1,
      backgroundColor: theme.colors.overlay,
      justifyContent: "flex-end",
    },
    backdropPress: {
      ...StyleSheet.absoluteFillObject,
    },
    sheetKeyboardWrap: {
      width: "100%",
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
      maxHeight: SHEET_MAX_HEIGHT,
    },
    sheetBrowse: {
      height: SHEET_MAX_HEIGHT,
    },
    sheetBodyPressable: {
      flex: 1,
      minHeight: 0,
    },
    browseContent: {
      flex: 1,
      minHeight: 0,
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
    chipScroll: {
      flexGrow: 0,
      flexShrink: 0,
    },
    chipRow: {
      flexDirection: "row",
      alignItems: "center",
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
      lineHeight: 20,
      color: theme.colors.textPrimary,
      paddingVertical: 2,
      paddingHorizontal: 0,
      minHeight: 24,
      includeFontPadding: false,
      textAlignVertical: "center",
    },
    scanButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingLeft: 4,
    },
    scanButtonPressed: {
      opacity: 0.75,
    },
    scanButtonDisabled: {
      opacity: 0.6,
    },
    scanStatusRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: -4,
      marginBottom: 10,
      paddingHorizontal: 4,
    },
    scanStatusText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textSecondary,
    },
    scanCancelBtn: {
      paddingHorizontal: 4,
      paddingVertical: 2,
    },
    scanCancelBtnPressed: {
      opacity: 0.7,
    },
    scanCancelText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: theme.colors.primary,
    },
    scanErrorText: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.error,
      marginTop: -4,
      marginBottom: 10,
      paddingHorizontal: 4,
    },
    scanResultsBlock: {
      gap: 8,
      marginBottom: 10,
    },
    scanResultsLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: theme.colors.primaryBright,
      paddingHorizontal: 4,
    },
    scanChipRow: {
      gap: 8,
      paddingHorizontal: 2,
    },
    scanChip: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.primary,
    },
    scanChipText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    fieldBlock: {
      marginBottom: 4,
    },
    fieldLabel: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textPrimary,
      marginBottom: 8,
      paddingHorizontal: 4,
    },
    listScroll: {
      flex: 1,
      minHeight: 0,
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
    optionRowSelected: {
      borderColor: theme.colors.primary,
      backgroundColor: theme.colors.surfaceStrong,
    },
    customRowWrap: {
      position: "relative",
    },
    customOptionRow: {
      paddingTop: 14,
      paddingRight: 40,
    },
    customDeleteBtn: {
      position: "absolute",
      top: 8,
      right: 8,
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      zIndex: 1,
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
    addCustomSticky: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 10,
      borderRadius: 16,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      marginBottom: 10,
      flexShrink: 0,
    },
    addCustomFooterTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    addCustomFooterHint: {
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
      marginTop: 16,
      ...theme.shadows.primary,
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: theme.colors.surface,
    },
  });
