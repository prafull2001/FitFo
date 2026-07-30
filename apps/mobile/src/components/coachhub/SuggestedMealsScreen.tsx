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
import type { NutritionMealPlanMeal } from "../../types";
import { HubScreenHeader } from "./HubScreenHeader";

const SLOT_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
  pre_workout: "Pre-workout",
  post_workout: "Post-workout",
};

interface SuggestedMealsScreenProps {
  meals: NutritionMealPlanMeal[];
  quickAddingId?: string | null;
  rerolling?: boolean;
  themeMode?: ThemeMode;
  onBack: () => void;
  onViewMeal: (meal: NutritionMealPlanMeal, index: number) => void;
  onQuickAdd: (meal: NutritionMealPlanMeal) => void;
  onRerollAll: () => void;
  onMakeMeal: () => void;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function titleCase(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function SuggestedMealsScreen({
  meals,
  quickAddingId = null,
  rerolling = false,
  themeMode = "dark",
  onBack,
  onViewMeal,
  onQuickAdd,
  onRerollAll,
  onMakeMeal,
}: SuggestedMealsScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const hasMeals = meals.length > 0;
  const isDark = themeMode === "dark";

  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <HubScreenHeader
        onBack={onBack}
        rightAction={
          hasMeals
            ? {
                icon: "refresh",
                onPress: onRerollAll,
                accessibilityLabel: "Reroll meals",
                accentCircle: true,
              }
            : undefined
        }
        themeMode={themeMode}
        title="Meals by FitFo"
      />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        {hasMeals ? (
          <Text style={styles.hint}>
            Tap + to log. Open a meal for the recipe, or reroll for new ideas.
          </Text>
        ) : null}

        {!hasMeals ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Ionicons color={c.primary} name="restaurant-outline" size={28} />
            </View>
            <Text style={styles.emptyTitle}>No FitFo meals yet</Text>
            <Text style={styles.emptyBody}>
              Suggested meals from your plan will show up here.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {meals.map((meal, index) => {
              const busy = quickAddingId === meal.meal_id;
              const name = meal.recipe?.name?.trim() || SLOT_LABELS[meal.slot] || titleCase(meal.slot);
              const slot = SLOT_LABELS[meal.slot] ?? titleCase(meal.slot);
              return (
                <View key={meal.meal_id} style={styles.row}>
                  <View style={styles.rowBody}>
                    <Text numberOfLines={1} style={styles.rowSlot}>
                      {slot}
                    </Text>
                    <Text numberOfLines={1} style={styles.rowTitle}>
                      {name}
                    </Text>
                    <Text numberOfLines={1} style={styles.rowMeta}>
                      {Math.round(num(meal.nutrition?.calories))} kcal ·{" "}
                      {Math.round(num(meal.nutrition?.protein_g))}p ·{" "}
                      {Math.round(num(meal.nutrition?.carbs_g))}c ·{" "}
                      {Math.round(num(meal.nutrition?.fat_g))}f
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel={`View ${name} recipe`}
                    accessibilityRole="button"
                    disabled={rerolling}
                    hitSlop={6}
                    onPress={() => onViewMeal(meal, index)}
                    style={[styles.iconBtn, rerolling ? styles.disabled : null]}
                  >
                    <Ionicons color={c.textMuted} name="book-outline" size={18} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Log ${name}`}
                    accessibilityRole="button"
                    disabled={busy || rerolling}
                    hitSlop={6}
                    onPress={() => onQuickAdd(meal)}
                    style={[
                      styles.addBtn,
                      busy || rerolling ? styles.addBtnDisabled : null,
                    ]}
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
          accessibilityLabel="Make me a meal"
          accessibilityRole="button"
          disabled={rerolling}
          onPress={onMakeMeal}
          style={({ pressed }) => [
            styles.makeMealBtn,
            pressed && !rerolling ? { opacity: 0.9 } : null,
            rerolling ? styles.disabled : null,
          ]}
        >
          <Ionicons color={c.primary} name="sparkles-outline" size={20} />
          <Text style={styles.makeMealBtnText}>Make me a meal</Text>
        </Pressable>
        <Text style={styles.makeMealHint}>Get a recipe from ingredients or an idea</Text>
        {hasMeals ? (
          <Pressable
            accessibilityLabel="Reroll meals"
            accessibilityRole="button"
            disabled={rerolling}
            onPress={onRerollAll}
            style={({ pressed }) => [
              styles.rerollBtn,
              pressed && !rerolling ? { opacity: 0.9 } : null,
              rerolling ? styles.disabled : null,
            ]}
          >
            {rerolling ? (
              <ActivityIndicator color={isDark ? "#080808" : c.surface} size="small" />
            ) : (
              <Ionicons
                color={isDark ? "#080808" : c.surface}
                name="refresh"
                size={20}
              />
            )}
            <Text style={styles.rerollBtnText}>
              {rerolling ? "Generating new meals…" : "Reroll meals"}
            </Text>
          </Pressable>
        ) : null}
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
    rowBody: { flex: 1, minWidth: 0, gap: 2 },
    rowSlot: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.primary,
    },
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
    disabled: { opacity: 0.5 },
    bottomBar: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 8,
      gap: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    makeMealBtn: {
      minHeight: 48,
      borderRadius: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderWidth: 1.5,
      borderColor: isDark ? "rgba(255,111,34,0.55)" : "rgba(71,88,240,0.45)",
      backgroundColor: isDark ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.06)",
    },
    makeMealBtnText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.primary,
    },
    makeMealHint: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
      color: c.textMuted,
      textAlign: "center",
      marginTop: -2,
      marginBottom: 2,
    },
    rerollBtn: {
      minHeight: 52,
      borderRadius: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: c.primary,
    },
    rerollBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: isDark ? "#080808" : c.surface,
    },
  });
}
