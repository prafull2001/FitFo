import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  View,
  Pressable,
  ScrollView,
  StyleSheet,
  Animated,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { Text, TextInput } from "../LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import type { ActiveExercisePreview } from "../../types";
import { getTheme, type ThemeMode } from "../../theme";
import { F } from "../../lib/fonts";
import { ExerciseThumb } from "./ExerciseThumb";
import {
  browseCatalogExercises,
  getExerciseSwapRecommendations,
  PICKER_MUSCLE_FILTERS,
  PICKER_MUSCLE_LABELS,
  type PickerMuscleFilter,
  type SwapContext,
} from "../../lib/exerciseSubstitutions";
import {
  listLocalCustomExercises,
  type LocalCustomExerciseRecord,
} from "../../lib/localCustomExercises";

const SHEET_MAX_HEIGHT = Math.round(Dimensions.get("window").height * 0.9);

interface WorkoutSwapSheetProps {
  exercise: ActiveExercisePreview | null;
  swapContext: SwapContext;
  /** Prefill search when opened from a coach swap suggestion. */
  initialQuery?: string | null;
  themeMode?: ThemeMode;
  userId?: string | null;
  onClose: () => void;
  onSwap: (exerciseId: string, nextName: string) => void;
  onDislike?: (exerciseId: string) => void;
  onEdit?: (exerciseId: string) => void;
}

interface SwapListItem {
  key: string;
  name: string;
  subtitle: string;
}

export default function WorkoutSwapSheet({
  exercise,
  swapContext,
  initialQuery = null,
  themeMode = "dark",
  userId = null,
  onClose,
  onSwap,
  onDislike,
  onEdit,
}: WorkoutSwapSheetProps) {
  const theme = useMemo(() => getTheme(themeMode), [themeMode]);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useScreenInsets();
  const slideAnim = useRef(new Animated.Value(600)).current;
  const [query, setQuery] = useState("");
  const [muscleFilter, setMuscleFilter] = useState<PickerMuscleFilter>("all");
  const [customExercises, setCustomExercises] = useState<
    LocalCustomExerciseRecord[]
  >([]);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (exercise) {
      setQuery((initialQuery ?? "").trim());
      setMuscleFilter("all");
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 65,
        friction: 11,
      }).start();
    } else {
      slideAnim.setValue(600);
    }
  }, [exercise?.id, initialQuery]);

  useEffect(() => {
    if (!exercise) {
      setCustomExercises([]);
      return;
    }
    let cancelled = false;
    void listLocalCustomExercises(userId)
      .then((rows) => {
        if (!cancelled) setCustomExercises(rows);
      })
      .catch(() => {
        if (!cancelled) setCustomExercises([]);
      });
    return () => {
      cancelled = true;
    };
  }, [exercise?.id, userId]);

  const trimmedQuery = query.trim();
  // The smart, source-aware recommendations only make sense as the default view
  // (no search, no muscle filter). Any query or filter means "let me browse the
  // whole library," so we fall through to the full catalog browse.
  const recommendedMode = !trimmedQuery && muscleFilter === "all";

  const excludeNames = useMemo(
    () => [...(swapContext.excludeNames ?? []), exercise?.name ?? ""].filter(Boolean),
    [swapContext.excludeNames, exercise?.name],
  );

  const items = useMemo<SwapListItem[]>(() => {
    if (!exercise) return [];
    if (recommendedMode) {
      return getExerciseSwapRecommendations(exercise.name, {
        ...swapContext,
        excludeNames,
      }).map((rec) => ({
        key: `rec:${rec.name}`,
        name: rec.name,
        subtitle: rec.reason,
      }));
    }
    return browseCatalogExercises({
      muscleGroup: muscleFilter,
      query,
      excludeNames,
      customExercises,
    }).map((entry) => ({
      key: entry.id,
      name: entry.name,
      subtitle: entry.isCustom
        ? `Saved on this device · ${PICKER_MUSCLE_LABELS[entry.pickerGroup]}`
        : `${PICKER_MUSCLE_LABELS[entry.pickerGroup]} · ${entry.movement}`,
    }));
  }, [
    exercise,
    recommendedMode,
    swapContext,
    excludeNames,
    muscleFilter,
    query,
    customExercises,
  ]);

  if (!exercise) return null;

  const sourceExercise = exercise;

  const applySwap = (name: string) => {
    const next = name.trim();
    if (!next) return;
    onSwap(sourceExercise.id, next);
    onClose();
  };

  const showCustomLink =
    trimmedQuery.length > 0 &&
    !items.some((item) => item.name.toLowerCase() === trimmedQuery.toLowerCase());

  return (
    <FitFoModal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="Close swap sheet"
          onPress={onClose}
          style={StyleSheet.absoluteFillObject}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.sheetKeyboardWrap}
        >
          <Animated.View
            style={[
              styles.sheet,
              {
                transform: [{ translateY: slideAnim }],
              },
              Platform.OS === "android"
                ? { paddingBottom: 24 + insets.bottom }
                : null,
            ]}
          >
            <View style={styles.handle} />

            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderText}>
                <Text style={styles.sheetEyebrow}>SWAP EXERCISE</Text>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {sourceExercise.name}
                </Text>
                <Text style={styles.sheetHint}>
                  Pick a replacement. Sets and rest carry over.
                </Text>
              </View>
              <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
                <Text style={styles.closeBtnText}>✕</Text>
              </Pressable>
            </View>

            {onDislike || onEdit ? (
              <View style={styles.actionRow}>
                {onEdit ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit sets, reps and rest"
                    onPress={() => {
                      onClose();
                      onEdit(sourceExercise.id);
                    }}
                    style={styles.actionChip}
                  >
                    <Ionicons
                      color={theme.colors.textSecondary}
                      name="create-outline"
                      size={15}
                    />
                    <Text style={styles.actionChipText}>Edit sets & rest</Text>
                  </Pressable>
                ) : null}
                {onDislike ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Don't use this exercise again"
                    onPress={() => {
                      onDislike(sourceExercise.id);
                      onClose();
                    }}
                    style={styles.actionChip}
                  >
                    <Ionicons
                      color={theme.colors.error}
                      name="thumbs-down-outline"
                      size={15}
                    />
                    <Text
                      style={[styles.actionChipText, { color: theme.colors.error }]}
                    >
                      Don't use again
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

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
                    <Text
                      style={[
                        styles.chipText,
                        active ? styles.chipTextActive : null,
                      ]}
                    >
                      {PICKER_MUSCLE_LABELS[filter]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.searchRow}>
              <Ionicons color={theme.colors.textMuted} name="search" size={16} />
              <TextInput
                ref={inputRef}
                value={query}
                onChangeText={setQuery}
                placeholder="Search our exercise library"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.searchInput}
                returnKeyType="search"
              />
              {trimmedQuery ? (
                <Pressable
                  accessibilityLabel="Clear search"
                  onPress={() => setQuery("")}
                  style={styles.clearBtn}
                  hitSlop={6}
                >
                  <Ionicons
                    color={theme.colors.textMuted}
                    name="close-circle"
                    size={18}
                  />
                </Pressable>
              ) : null}
            </View>

            <Text style={styles.sectionLabel}>
              {recommendedMode
                ? "RECOMMENDED SWAPS"
                : trimmedQuery
                  ? "SEARCH RESULTS"
                  : `${PICKER_MUSCLE_LABELS[muscleFilter].toUpperCase()} EXERCISES`}
            </Text>

            <ScrollView
              style={styles.listScroll}
              contentContainerStyle={styles.list}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {items.length === 0 ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>No library matches</Text>
                  <Text style={styles.emptyBody}>
                    Try another search or muscle group{trimmedQuery ? ", or use your typed name as a custom exercise below" : ""}.
                  </Text>
                </View>
              ) : (
                items.map((item) => (
                  <Pressable
                    key={item.key}
                    onPress={() => applySwap(item.name)}
                    style={styles.optionRow}
                  >
                    <ExerciseThumb
                      exerciseName={item.name}
                      index={0}
                      size="compact"
                      themeMode={themeMode}
                    />
                    <View style={styles.optionCopy}>
                      <Text style={styles.optionName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.optionReason} numberOfLines={1}>
                        {item.subtitle}
                      </Text>
                    </View>
                    <Ionicons
                      color={theme.colors.textMuted}
                      name="swap-horizontal"
                      size={18}
                    />
                  </Pressable>
                ))
              )}
            </ScrollView>

            {showCustomLink ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Use custom exercise ${trimmedQuery}`}
                onPress={() => applySwap(trimmedQuery)}
                style={styles.customLink}
              >
                <Ionicons
                  color={theme.colors.textMuted}
                  name="create-outline"
                  size={16}
                />
                <Text style={styles.customLinkText}>
                  Use “{trimmedQuery}” as custom
                </Text>
              </Pressable>
            ) : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: theme.colors.overlay,
      justifyContent: "flex-end",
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
      paddingBottom: 24,
      height: SHEET_MAX_HEIGHT,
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
      marginBottom: 12,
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
    actionRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 12,
    },
    actionChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    actionChipText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textSecondary,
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
    clearBtn: {
      alignItems: "center",
      justifyContent: "center",
    },
    sectionLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      color: theme.colors.textMuted,
      marginBottom: 8,
    },
    listScroll: {
      flex: 1,
      minHeight: 0,
    },
    list: {
      gap: 8,
      paddingBottom: 8,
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
      paddingHorizontal: 8,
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
    customLink: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 6,
      paddingVertical: 10,
    },
    customLinkText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
    },
  });
