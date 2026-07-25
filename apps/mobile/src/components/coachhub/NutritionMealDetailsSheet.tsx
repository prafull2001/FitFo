import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { FitFoModal } from "../../lib/appInsets";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionMealPlanMeal } from "../../types";
import { Text } from "../LocalizedText";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface NutritionMealDetailsSheetProps {
  dayLabel?: string;
  meal: NutritionMealPlanMeal;
  onClose: () => void;
  onLog: () => void;
  /** Swap this planned meal for a different suggestion (persists to the plan). */
  onReroll: () => void;
  rerolling?: boolean;
  themeMode?: ThemeMode;
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function titleCase(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 100) / 100);
}

function formatIngredient(ingredient: { item: string; amount: number; unit: string }): string {
  const amount = formatAmount(num(ingredient.amount));
  const unit = String(ingredient.unit || "").trim();
  const item = String(ingredient.item || "Ingredient").trim();
  if (unit === "count" || unit === "counts") return `${amount} ${item}`.trim();
  return [amount, unit, item].filter(Boolean).join(" ");
}

function recipeSteps(instructions: string | string[] | null | undefined): string[] {
  if (Array.isArray(instructions)) {
    return instructions.map((step) => step.trim()).filter(Boolean);
  }
  if (typeof instructions !== "string") return [];
  return instructions
    .split(/\n+/)
    .map((step) => step.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
}

export function NutritionMealDetailsSheet({
  dayLabel,
  meal,
  onClose,
  onLog,
  onReroll,
  rerolling = false,
  themeMode = "dark",
}: NutritionMealDetailsSheetProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const styles = createStyles(themeMode);
  const recipe = meal.recipe;
  const steps = recipeSteps(recipe?.instructions);
  const ingredients = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
  const title = recipe?.name?.trim() || titleCase(meal.slot);
  const eyebrow = [dayLabel, titleCase(meal.slot)].filter(Boolean).join(" · ");
  const macros = [
    { label: "Calories", value: num(meal.nutrition?.calories), unit: "cal" },
    { label: "Protein", value: num(meal.nutrition?.protein_g), unit: "g" },
    { label: "Carbs", value: num(meal.nutrition?.carbs_g), unit: "g" },
    { label: "Fat", value: num(meal.nutrition?.fat_g), unit: "g" },
  ];

  return (
    <FitFoModal animationType="slide" onRequestClose={onClose} transparent visible>
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Close meal details"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdrop}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>{eyebrow}</Text>
              <Text style={styles.title}>{title}</Text>
              {recipe?.servings ? (
                <Text style={styles.servings}>
                  Makes {recipe.servings} {recipe.servings === 1 ? "serving" : "servings"}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityLabel="Close meal details"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={styles.closeButton}
            >
              <Ionicons color={c.textMuted} name="close" size={22} />
            </Pressable>
          </View>

          <ScrollView
            alwaysBounceVertical={false}
            bounces={false}
            contentContainerStyle={styles.content}
            nestedScrollEnabled
            style={styles.scrollView}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Estimated macros</Text>
              <View style={styles.macroGrid}>
                {macros.map((macro) => (
                  <View key={macro.label} style={styles.macroTile}>
                    <Text style={styles.macroValue}>
                      {Math.round(macro.value)}
                      <Text style={styles.macroUnit}>{macro.unit}</Text>
                    </Text>
                    <Text style={styles.macroLabel}>{macro.label}</Text>
                  </View>
                ))}
              </View>
            </View>

            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Ingredients</Text>
                <Text style={styles.sectionMeta}>{ingredients.length} items</Text>
              </View>
              {ingredients.length ? (
                <View style={styles.listCard}>
                  {ingredients.map((ingredient, index) => (
                    <View
                      key={`${ingredient.item}-${index}`}
                      style={[styles.ingredientRow, index > 0 ? styles.rowBorder : null]}
                    >
                      <View style={styles.ingredientDot} />
                      <Text style={styles.ingredientText}>{formatIngredient(ingredient)}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.emptyText}>No ingredient list is available for this meal yet.</Text>
              )}
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Recipe</Text>
              {steps.length ? (
                <View style={styles.steps}>
                  {steps.map((step, index) => (
                    <View key={`${index}-${step}`} style={styles.stepRow}>
                      <View style={styles.stepNumber}>
                        <Text style={styles.stepNumberText}>{index + 1}</Text>
                      </View>
                      <Text style={styles.stepText}>{step}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.emptyText}>No preparation steps are available for this meal yet.</Text>
              )}
            </View>

            <Text style={styles.disclaimer}>
              Macros are estimates and can vary by brand, preparation, and serving size.
            </Text>
          </ScrollView>

          <View style={styles.swapHintRow}>
            <Ionicons color={c.textMuted} name="swap-horizontal" size={14} />
            <Text style={styles.swapHint}>
              Don&apos;t like this meal? Swap it for a different option — it&apos;ll stay changed on your plan.
            </Text>
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityLabel="Swap this meal for another option"
              accessibilityRole="button"
              disabled={rerolling}
              onPress={onReroll}
              style={[styles.swapButton, rerolling ? styles.disabled : null]}
            >
              {rerolling ? (
                <ActivityIndicator color={c.primary} size="small" />
              ) : (
                <Ionicons color={c.primary} name="swap-horizontal" size={18} />
              )}
              <Text style={styles.swapButtonText}>{rerolling ? "Swapping…" : "Swap meal"}</Text>
            </Pressable>
            <Pressable
              accessibilityLabel={`Log ${title}`}
              accessibilityRole="button"
              disabled={rerolling}
              onPress={onLog}
              style={[styles.logButton, rerolling ? styles.disabled : null]}
            >
              <Ionicons color={isDark ? "#1A0A02" : c.surface} name="add" size={19} />
              <Text style={styles.logButtonText}>Log this meal</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </FitFoModal>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  return StyleSheet.create({
    modalRoot: {
      flex: 1,
      justifyContent: "flex-end",
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.68)",
    },
    sheet: {
      height: "94%",
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: isDark ? "rgba(255,111,34,0.28)" : c.borderSoft,
      backgroundColor: c.surface,
      overflow: "hidden",
    },
    scrollView: { flex: 1 },
    handle: {
      alignSelf: "center",
      width: 42,
      height: 4,
      borderRadius: 2,
      marginTop: 9,
      backgroundColor: c.borderSoft,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 14,
      paddingHorizontal: 20,
      paddingTop: 17,
      paddingBottom: 18,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    headerCopy: { flex: 1, minWidth: 0 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: c.primary,
    },
    title: {
      marginTop: 7,
      fontFamily: F.black,
      fontSize: 24,
      lineHeight: 29,
      letterSpacing: -0.5,
      color: c.textPrimary,
    },
    servings: { marginTop: 6, fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    closeButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    content: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 24, gap: 26 },
    section: { gap: 12 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    sectionTitle: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    sectionMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    macroGrid: { flexDirection: "row", gap: 7 },
    macroTile: {
      flex: 1,
      minWidth: 0,
      alignItems: "center",
      paddingHorizontal: 4,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
    },
    macroValue: { fontFamily: F.black, fontSize: 16, color: c.textPrimary },
    macroUnit: { fontFamily: F.bold, fontSize: 10, color: c.textMuted },
    macroLabel: {
      marginTop: 3,
      fontFamily: F.bold,
      fontSize: 8,
      letterSpacing: 0.5,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    listCard: {
      overflow: "hidden",
      borderRadius: 14,
      paddingHorizontal: 14,
      backgroundColor: c.surfaceMuted,
    },
    ingredientRow: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 13 },
    rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    ingredientDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary },
    ingredientText: { flex: 1, fontFamily: F.medium, fontSize: 14, lineHeight: 19, color: c.textSecondary },
    steps: { gap: 16 },
    stepRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    stepNumber: {
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    stepNumberText: { fontFamily: F.bold, fontSize: 11, color: c.primary },
    stepText: { flex: 1, paddingTop: 2, fontFamily: F.medium, fontSize: 14, lineHeight: 21, color: c.textSecondary },
    emptyText: { fontFamily: F.medium, fontSize: 13, lineHeight: 19, color: c.textMuted },
    disclaimer: {
      paddingTop: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 16,
      color: c.textMuted,
    },
    swapHintRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    swapHint: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: c.textMuted,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 28,
      backgroundColor: c.surface,
    },
    swapButton: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 18,
      borderRadius: COACHING_PAGE.btnRadius,
      borderWidth: 1.5,
      borderColor: isDark ? "rgba(255,111,34,0.55)" : "rgba(71,88,240,0.45)",
      backgroundColor: isDark ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.06)",
    },
    swapButtonText: { fontFamily: F.bold, fontSize: 14, color: c.primary },
    logButton: {
      minHeight: 48,
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.primary,
    },
    logButtonText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: isDark ? "#1A0A02" : c.surface,
    },
    disabled: { opacity: 0.55 },
  });
};
