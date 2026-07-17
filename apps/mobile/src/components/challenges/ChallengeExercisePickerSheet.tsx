import { useEffect, useMemo, useState } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Text, TextInput } from "../LocalizedText";
import {
  PICKER_MUSCLE_FILTERS,
  PICKER_MUSCLE_LABELS,
  browseCatalogExercises,
} from "../../lib/exerciseSubstitutions";
import { getTheme, type ThemeMode } from "../../theme";

interface ChallengeExercisePickerSheetProps {
  visible: boolean;
  onDismiss: () => void;
  /** Names already chosen — hidden from the list so you can't add twice. */
  excludeNames?: string[];
  onSelect: (exerciseName: string) => void;
  themeMode?: ThemeMode;
  /** Render inside an existing modal instead of opening a second native modal. */
  embedded?: boolean;
}

/**
 * A read-only catalog search that returns one canonical exercise NAME. Reuses
 * the same dataset as the workout exercise picker so challenge targets match
 * what gets written to lift_set_logs (and therefore auto-track progress).
 */
export function ChallengeExercisePickerSheet({
  visible,
  onDismiss,
  excludeNames = [],
  onSelect,
  themeMode = "dark",
  embedded = false,
}: ChallengeExercisePickerSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = getTheme(themeMode);
  const styles = createStyles(theme, insets.bottom);

  const [query, setQuery] = useState("");
  const [muscleFilter, setMuscleFilter] = useState<
    (typeof PICKER_MUSCLE_FILTERS)[number]
  >("all");

  useEffect(() => {
    if (visible) {
      setQuery("");
      setMuscleFilter("all");
    }
  }, [visible]);

  const results = useMemo(
    () =>
      browseCatalogExercises({
        muscleGroup: muscleFilter,
        query,
        excludeNames,
        limit: 80,
      }).filter((entry) => !entry.isCustom),
    [muscleFilter, query, excludeNames],
  );

  if (!visible) {
    return null;
  }

  const sheetBody = (
    <View style={styles.sheet}>
      <View style={styles.handle} />
      <View style={styles.header}>
        <Text style={styles.title}>Add an exercise</Text>
        <Pressable hitSlop={10} onPress={onDismiss}>
          <Ionicons color={theme.colors.textMuted} name="close" size={22} />
        </Pressable>
      </View>

      <View style={styles.searchRow}>
        <Ionicons color={theme.colors.textMuted} name="search" size={16} />
        <TextInput
          autoFocus
          onChangeText={setQuery}
          placeholder="Search exercises"
          placeholderTextColor={theme.colors.textMuted}
          returnKeyType="search"
          style={styles.searchInput}
          value={query}
        />
      </View>

      <ScrollView
        horizontal
        contentContainerStyle={styles.chipRow}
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

      <ScrollView
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.listScroll}
      >
        {results.length === 0 ? (
          <Text style={styles.empty}>No matches. Try another search.</Text>
        ) : (
          results.map((entry) => (
            <Pressable
              key={entry.id}
              onPress={() => {
                onSelect(entry.name);
                onDismiss();
              }}
              style={styles.row}
            >
              <View style={styles.rowCopy}>
                <Text style={styles.rowName}>{entry.name}</Text>
                <Text numberOfLines={1} style={styles.rowMeta}>
                  {PICKER_MUSCLE_LABELS[entry.pickerGroup]} · {entry.movement}
                </Text>
              </View>
              <Ionicons color={theme.colors.primary} name="add-circle" size={22} />
            </Pressable>
          ))
        )}
      </ScrollView>
    </View>
  );

  if (embedded) {
    return (
      <View style={styles.embeddedOverlay}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.embeddedScrim} />
        {sheetBody}
      </View>
    );
  }

  return (
    <FitFoModal animationType="slide" onRequestClose={onDismiss} transparent visible={visible}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.backdropTap} />
        {sheetBody}
      </View>
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>, bottomInset: number) =>
  StyleSheet.create({
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.55)" },
    embeddedOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 20,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    embeddedScrim: {
      ...StyleSheet.absoluteFillObject,
    },
    backdropTap: { flex: 1 },
    sheet: {
      maxHeight: "82%",
      width: "100%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: theme.colors.background,
      borderTopWidth: 1,
      borderColor: theme.colors.borderSoft,
      paddingTop: 10,
      paddingHorizontal: 18,
      paddingBottom: Math.max(bottomInset, 16),
    },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 999,
      backgroundColor: theme.colors.borderSoft,
      marginBottom: 12,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    title: { color: theme.colors.textPrimary, fontSize: 20, fontWeight: "800" },
    searchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      height: 44,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      marginBottom: 10,
    },
    searchInput: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 15,
      paddingVertical: 0,
    },
    chipScroll: {
      flexGrow: 0,
      flexShrink: 0,
    },
    chipRow: { gap: 8, paddingBottom: 10, alignItems: "center" },
    chip: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    chipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
    chipText: { color: theme.colors.textSecondary, fontSize: 13, fontWeight: "700" },
    chipTextActive: { color: "#FFFFFF" },
    listScroll: { maxHeight: 360 },
    list: { gap: 8, paddingBottom: 8 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    rowCopy: { flex: 1, gap: 2 },
    rowName: { color: theme.colors.textPrimary, fontSize: 15, fontWeight: "700" },
    rowMeta: { color: theme.colors.textMuted, fontSize: 12 },
    empty: { color: theme.colors.textMuted, fontSize: 13, paddingVertical: 20, textAlign: "center" },
  });
