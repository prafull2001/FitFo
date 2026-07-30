import { useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionSavedMeal } from "../../types";
import { HubScreenHeader } from "./HubScreenHeader";

interface SavedMealsScreenProps {
  meals: NutritionSavedMeal[];
  quickAddingId?: string | null;
  themeMode?: ThemeMode;
  onBack: () => void;
  onQuickAdd: (meal: NutritionSavedMeal) => void;
  onEdit: (meal: NutritionSavedMeal) => void;
  onRemoveMeal: (meal: NutritionSavedMeal) => void;
  onSaveNew: () => void;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function SavedMealsScreen({
  meals,
  quickAddingId = null,
  themeMode = "dark",
  onBack,
  onQuickAdd,
  onEdit,
  onRemoveMeal,
  onSaveNew,
}: SavedMealsScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const hasMeals = meals.length > 0;

  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <HubScreenHeader onBack={onBack} themeMode={themeMode} title="Saved meals" />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {hasMeals ? (
          <Text style={styles.hint}>
            Tap + to log to today. Edit to change a meal. Long-press to remove.
          </Text>
        ) : null}

        {!hasMeals ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons color={c.primary} name="folder-outline" size={28} />
            </View>
            <Text style={styles.emptyTitle}>No saved meals yet</Text>
            <Text style={styles.emptyBody}>
              Save meals you eat often, then one-tap log them from here.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {meals.map((meal) => {
              const busy = quickAddingId === meal.id;
              return (
                <View key={meal.id} style={styles.row}>
                  <View style={styles.rowBody}>
                    <Text numberOfLines={1} style={styles.rowTitle}>
                      {meal.name || "Saved meal"}
                    </Text>
                    <Text numberOfLines={1} style={styles.rowMeta}>
                      {Math.round(num(meal.total_calories))} kcal ·{" "}
                      {Math.round(num(meal.total_protein_g))}p ·{" "}
                      {Math.round(num(meal.total_carbs_g))}c ·{" "}
                      {Math.round(num(meal.total_fat_g))}f
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel={`Edit ${meal.name}`}
                    accessibilityRole="button"
                    hitSlop={6}
                    onLongPress={() => onRemoveMeal(meal)}
                    onPress={() => onEdit(meal)}
                    style={styles.iconBtn}
                  >
                    <Ionicons color={c.textMuted} name="create-outline" size={20} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Log ${meal.name} to today`}
                    accessibilityRole="button"
                    disabled={busy}
                    hitSlop={6}
                    onLongPress={() => onRemoveMeal(meal)}
                    onPress={() => onQuickAdd(meal)}
                    style={[styles.addBtn, busy ? styles.addBtnDisabled : null]}
                  >
                    {busy ? (
                      <ActivityIndicator color={c.primary} size="small" />
                    ) : (
                      <Ionicons color={c.primary} name="add" size={22} />
                    )}
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={styles.bottomBar}>
        <Pressable
          accessibilityLabel="Create new meal"
          accessibilityRole="button"
          onPress={onSaveNew}
          style={({ pressed }) => [styles.createBtn, pressed ? { opacity: 0.9 } : null]}
        >
          <Ionicons
            color={themeMode === "dark" ? "#080808" : c.surface}
            name="add"
            size={20}
          />
          <Text style={styles.createBtnText}>Create new meal</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: c.background,
    },
    scroll: { flex: 1 },
    content: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 24,
      gap: 14,
      flexGrow: 1,
    },
    hint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      paddingHorizontal: 2,
    },
    empty: {
      flexGrow: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 24,
      paddingBottom: 24,
    },
    emptyIcon: {
      width: 64,
      height: 64,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
      marginBottom: 4,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 18,
      color: c.textPrimary,
    },
    emptyBody: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textMuted,
      textAlign: "center",
    },
    list: { gap: 8 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 14,
      paddingHorizontal: 14,
      borderRadius: 16,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    rowBody: { flex: 1, minWidth: 0, gap: 3 },
    rowTitle: {
      fontFamily: F.bold,
      fontSize: 16,
      color: c.textPrimary,
    },
    rowMeta: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    iconBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    addBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    addBtnDisabled: { opacity: 0.5 },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    createBtn: {
      minHeight: 52,
      borderRadius: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: c.primary,
    },
    createBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: isDark ? "#080808" : c.surface,
    },
  });
}
