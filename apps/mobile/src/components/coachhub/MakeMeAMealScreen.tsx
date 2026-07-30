import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { generateClientRecipe } from "../../lib/api";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionMealPlanMeal } from "../../types";
import { HubScreenHeader } from "./HubScreenHeader";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

const EXAMPLES = [
  "chicken, rice, broccoli",
  "eggs, spinach, feta",
  "high-protein taco bowl",
];

interface MakeMeAMealScreenProps {
  accessToken: string;
  logging?: boolean;
  themeMode?: ThemeMode;
  onBack: () => void;
  onLog: (meal: NutritionMealPlanMeal) => void;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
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

export function MakeMeAMealScreen({
  accessToken,
  logging = false,
  themeMode = "dark",
  onBack,
  onLog,
}: MakeMeAMealScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);

  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meal, setMeal] = useState<NutritionMealPlanMeal | null>(null);

  const generate = async (nextPrompt?: string) => {
    const text = (nextPrompt ?? prompt).trim();
    if (text.length < 2) {
      setError("Describe a meal or list a few ingredients.");
      return;
    }
    setPrompt(text);
    setBusy(true);
    setError(null);
    try {
      const result = await generateClientRecipe(accessToken, text);
      if (!result.meal?.recipe?.name) {
        throw new Error("No recipe came back. Try a different description.");
      }
      setMeal(result.meal);
      hapticLightTap();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate a recipe.");
    } finally {
      setBusy(false);
    }
  };

  if (meal) {
    const recipe = meal.recipe;
    const title = recipe?.name?.trim() || "Your meal";
    const ingredients = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
    const steps = recipeSteps(recipe?.instructions);
    const macros = [
      { label: "Calories", value: num(meal.nutrition?.calories), unit: "cal" },
      { label: "Protein", value: num(meal.nutrition?.protein_g), unit: "g" },
      { label: "Carbs", value: num(meal.nutrition?.carbs_g), unit: "g" },
      { label: "Fat", value: num(meal.nutrition?.fat_g), unit: "g" },
    ];

    return (
      <SafeAreaView edges={["bottom"]} style={styles.root}>
        <HubScreenHeader onBack={onBack} themeMode={themeMode} title="Your recipe" />
        <ScrollView
          contentContainerStyle={styles.resultContent}
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
          <Text style={styles.resultTitle}>{title}</Text>
          {recipe?.servings ? (
            <Text style={styles.servings}>
              Makes {recipe.servings} {recipe.servings === 1 ? "serving" : "servings"}
            </Text>
          ) : null}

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
              <Text style={styles.emptyText}>No ingredient list available.</Text>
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
              <Text style={styles.emptyText}>No preparation steps available.</Text>
            )}
          </View>

          <Text style={styles.disclaimer}>
            Macros are estimates and can vary by brand, preparation, and serving size.
          </Text>
        </ScrollView>

        <View style={styles.bottomBar}>
          <Pressable
            accessibilityLabel="Try again"
            accessibilityRole="button"
            disabled={busy || logging}
            onPress={() => void generate()}
            style={({ pressed }) => [
              styles.secondaryBtn,
              pressed && !busy ? { opacity: 0.88 } : null,
              busy || logging ? styles.disabled : null,
            ]}
          >
            {busy ? (
              <ActivityIndicator color={c.primary} size="small" />
            ) : (
              <Ionicons color={c.primary} name="refresh" size={18} />
            )}
            <Text style={styles.secondaryBtnText}>{busy ? "Generating…" : "Try again"}</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Add to today"
            accessibilityRole="button"
            disabled={busy || logging}
            onPress={() => onLog(meal)}
            style={({ pressed }) => [
              styles.primaryBtn,
              pressed && !logging ? { opacity: 0.9 } : null,
              busy || logging ? styles.disabled : null,
            ]}
          >
            {logging ? (
              <ActivityIndicator color={isDark ? "#080808" : c.surface} size="small" />
            ) : (
              <Ionicons color={isDark ? "#080808" : c.surface} name="add" size={20} />
            )}
            <Text style={styles.primaryBtnText}>
              {logging ? "Logging…" : "Add to today"}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <HubScreenHeader onBack={onBack} themeMode={themeMode} title="Make me a meal" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.promptContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
          <Text style={styles.hint}>
            Want something to cook? List ingredients you have, or name a dish.
            FitFo gives you a full recipe (not just macros to log).
          </Text>
          <View style={styles.promptCard}>
            <TextInput
              autoFocus
              multiline
              onChangeText={(value) => {
                setPrompt(value);
                setError(null);
              }}
              placeholder="e.g. chicken thighs, sweet potato, asparagus"
              placeholderTextColor={c.textMuted}
              style={styles.promptInput}
              value={prompt}
            />
          </View>
          <View style={styles.examples}>
            {EXAMPLES.map((example) => (
              <Pressable
                key={example}
                onPress={() => {
                  setPrompt(example);
                  setError(null);
                }}
                style={({ pressed }) => [styles.exampleChip, pressed ? { opacity: 0.8 } : null]}
              >
                <Text style={styles.exampleChipText}>{example}</Text>
              </Pressable>
            ))}
          </View>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </ScrollView>

        <View style={styles.bottomBar}>
          <Pressable
            accessibilityLabel="Generate recipe"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void generate()}
            style={({ pressed }) => [
              styles.generateBtn,
              pressed && !busy ? { opacity: 0.9 } : null,
              busy ? styles.disabled : null,
            ]}
          >
            {busy ? (
              <ActivityIndicator color={isDark ? "#080808" : c.surface} size="small" />
            ) : (
              <Ionicons color={isDark ? "#080808" : c.surface} name="sparkles" size={20} />
            )}
            <Text style={styles.generateBtnText}>
              {busy ? "Making your meal…" : "Generate recipe"}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    flex: { flex: 1 },
    scroll: { flex: 1 },
    promptContent: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 24,
      gap: 14,
    },
    hint: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: c.textMuted,
    },
    promptCard: {
      borderRadius: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 140,
    },
    promptInput: {
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 22,
      color: c.textPrimary,
      minHeight: 116,
      textAlignVertical: "top",
    },
    examples: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    exampleChip: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: c.surfaceMuted,
    },
    exampleChipText: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
    errorText: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.error,
    },
    bottomBar: {
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    generateBtn: {
      flex: 1,
      minHeight: 52,
      borderRadius: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: c.primary,
    },
    generateBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: isDark ? "#080808" : c.surface,
    },
    resultContent: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 28,
      gap: 22,
    },
    resultTitle: {
      fontFamily: F.black,
      fontSize: 24,
      lineHeight: 29,
      letterSpacing: -0.4,
      color: c.textPrimary,
    },
    servings: {
      marginTop: -12,
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
    },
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
      backgroundColor: c.surface,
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
      backgroundColor: c.surface,
    },
    ingredientRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 11,
      paddingVertical: 13,
    },
    rowBorder: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
    },
    ingredientDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: c.primary,
    },
    ingredientText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 19,
      color: c.textSecondary,
    },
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
    stepText: {
      flex: 1,
      paddingTop: 2,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 21,
      color: c.textSecondary,
    },
    emptyText: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 19,
      color: c.textMuted,
    },
    disclaimer: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 16,
      color: c.textMuted,
    },
    secondaryBtn: {
      minHeight: 52,
      paddingHorizontal: 14,
      borderRadius: COACHING_PAGE.btnRadius,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderWidth: 1.5,
      borderColor: isDark ? "rgba(255,111,34,0.55)" : "rgba(71,88,240,0.45)",
      backgroundColor: isDark ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.06)",
    },
    secondaryBtnText: { fontFamily: F.bold, fontSize: 14, color: c.primary },
    primaryBtn: {
      flex: 1,
      minHeight: 52,
      borderRadius: COACHING_PAGE.btnRadius,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: c.primary,
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: isDark ? "#080808" : c.surface,
    },
    disabled: { opacity: 0.55 },
  });
}
