import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { Text, TextInput } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { createSavedNutritionMeal, updateSavedNutritionMeal } from "../../lib/api";
import {
  buildEmptyMealDraft,
  mergeMealDraft,
  removeMealItem,
  roundMacro,
  savedMealPayloadFromParsed,
  withMealTotals,
  type ParsedMeal,
} from "../../lib/nutritionMealLogging";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionFoodItem } from "../../types";
import {
  FoodLoggingModal,
  type FoodLoggingInitialMode,
} from "./FoodLoggingModal";
import { HubScreenHeader } from "./HubScreenHeader";

const MACRO_COLORS = {
  protein: "#FF6F22",
  carbs: "#5B9FFF",
  fat: "#F0B429",
} as const;

const ADD_ACTIONS: ReadonlyArray<{
  key: FoodLoggingInitialMode;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "search", label: "Search", icon: "search" },
  { key: "describe", label: "Describe", icon: "create-outline" },
  { key: "scan", label: "Scan", icon: "camera-outline" },
  { key: "quick_add", label: "Macros", icon: "calculator-outline" },
];

interface CreateSavedMealScreenProps {
  accessToken: string;
  clientId?: string | null;
  commonFoods?: NutritionFoodItem[];
  quickFoods?: NutritionFoodItem[];
  /** Prefill when editing an existing saved meal. */
  initialMeal?: ParsedMeal | null;
  editingSavedId?: string | null;
  themeMode?: ThemeMode;
  onBack: () => void;
  onSaved: () => void;
}

export function CreateSavedMealScreen({
  accessToken,
  clientId = null,
  commonFoods = [],
  quickFoods = [],
  initialMeal = null,
  editingSavedId = null,
  themeMode = "dark",
  onBack,
  onSaved,
}: CreateSavedMealScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const styles = useMemo(() => createStyles(themeMode), [themeMode]);
  const [draft, setDraft] = useState<ParsedMeal>(
    () => initialMeal ?? buildEmptyMealDraft(),
  );
  const [saving, setSaving] = useState(false);
  const [addMode, setAddMode] = useState<FoodLoggingInitialMode | null>(null);
  const isEditing = Boolean(editingSavedId);

  const totals = draft.totalMacros;
  const cal = roundMacro(totals.calories);
  const protein = roundMacro(totals.protein);
  const carbs = roundMacro(totals.carbs);
  const fat = roundMacro(totals.fat);
  const macroCals = protein * 4 + carbs * 4 + fat * 9;
  const pct = (grams: number, perGram: number) => {
    if (macroCals <= 0) return 0;
    return Math.round(((grams * perGram) / macroCals) * 100);
  };

  const canSave =
    Boolean(draft.name.trim()) &&
    (draft.items.length > 0 || cal > 0 || protein > 0 || carbs > 0 || fat > 0);

  const save = async () => {
    if (!canSave || saving) return;
    if (!draft.name.trim()) {
      Alert.alert("Name your meal", "Add a name before saving.");
      return;
    }
    if (!draft.items.length && cal <= 0 && protein <= 0 && carbs <= 0 && fat <= 0) {
      Alert.alert("Add food", "Add at least one food or enter macros.");
      return;
    }
    setSaving(true);
    try {
      const named = withMealTotals({ ...draft, name: draft.name.trim() });
      const payload =
        named.items.length > 0
          ? savedMealPayloadFromParsed(named)
          : savedMealPayloadFromParsed(
              withMealTotals({
                ...named,
                items: [
                  {
                    id: `manual-${Date.now()}`,
                    name: named.name,
                    amount: 1,
                    unit: "entry",
                    macros: { ...named.totalMacros },
                    baseAmount: 1,
                    baseMacros: { ...named.totalMacros },
                    confidence: "high",
                    assumptions: [],
                    source: "quick_add",
                  },
                ],
              }),
            );
      if (editingSavedId) {
        await updateSavedNutritionMeal(accessToken, editingSavedId, payload);
      } else {
        await createSavedNutritionMeal(accessToken, payload);
      }
      hapticLightTap();
      onSaved();
    } catch (e) {
      Alert.alert(
        "Couldn't save meal",
        e instanceof Error ? e.message : "Try again in a moment.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <HubScreenHeader
        onBack={onBack}
        themeMode={themeMode}
        title={isEditing ? "Edit meal" : "Create a meal"}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <TextInput
          accessibilityLabel="Meal name"
          onChangeText={(name) => setDraft((cur) => ({ ...cur, name }))}
          placeholder="Name your meal"
          placeholderTextColor={c.textMuted}
          style={styles.nameInput}
          value={draft.name}
        />

        <View style={styles.macroCard}>
          <CalorieRing calories={cal} themeMode={themeMode} />
          <View style={styles.macroCols}>
            <MacroStat
              color={MACRO_COLORS.carbs}
              grams={carbs}
              label="Carbs"
              percent={pct(carbs, 4)}
              styles={styles}
            />
            <MacroStat
              color={MACRO_COLORS.fat}
              grams={fat}
              label="Fat"
              percent={pct(fat, 9)}
              styles={styles}
            />
            <MacroStat
              color={MACRO_COLORS.protein}
              grams={protein}
              label="Protein"
              percent={pct(protein, 4)}
              styles={styles}
            />
          </View>
        </View>

        <View style={styles.addGrid}>
          {ADD_ACTIONS.map((action) => (
            <Pressable
              accessibilityLabel={action.label}
              accessibilityRole="button"
              key={action.key}
              onPress={() => {
                hapticLightTap();
                setAddMode(action.key);
              }}
              style={({ pressed }) => [styles.addTile, pressed ? { opacity: 0.8 } : null]}
            >
              <Ionicons color={c.primary} name={action.icon} size={22} />
              <Text style={styles.addTileText}>{action.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Meal items</Text>
          {draft.items.length === 0 ? (
            <Text style={styles.sectionEmpty}>Add foods to build this meal.</Text>
          ) : (
            draft.items.map((item) => (
              <View key={item.id} style={styles.itemRow}>
                <View style={styles.itemBody}>
                  <Text numberOfLines={1} style={styles.itemName}>
                    {item.name}
                  </Text>
                  <Text style={styles.itemMeta}>
                    {roundMacro(item.macros.calories)} cal · {roundMacro(item.macros.protein)}p ·{" "}
                    {roundMacro(item.macros.carbs)}c · {roundMacro(item.macros.fat)}f
                  </Text>
                </View>
                <Pressable
                  accessibilityLabel={`Remove ${item.name}`}
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setDraft((cur) => removeMealItem(cur, item.id))}
                  style={styles.itemRemove}
                >
                  <Ionicons color={c.textMuted} name="close" size={16} />
                </Pressable>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          accessibilityLabel="Save meal"
          accessibilityRole="button"
          disabled={saving}
          onPress={() => {
            if (!canSave || saving) {
              Alert.alert("Almost there", "Name the meal and add at least one food or macros.");
              return;
            }
            void save();
          }}
          style={({ pressed }) => [
            styles.saveBtn,
            saving ? styles.saveBtnDisabled : null,
            pressed && !saving ? { opacity: 0.9 } : null,
          ]}
        >
          {saving ? (
            <ActivityIndicator color={themeMode === "dark" ? "#080808" : c.surface} size="small" />
          ) : (
            <Text style={styles.saveBtnText}>Save</Text>
          )}
        </Pressable>
      </View>

      {addMode ? (
        <FoodLoggingModal
          accessToken={accessToken}
          clientId={clientId}
          commonFoods={commonFoods}
          composeMode
          initialMode={addMode}
          onClose={() => setAddMode(null)}
          onCompose={(meal) => {
            setDraft((cur) => mergeMealDraft(cur, meal));
            setAddMode(null);
          }}
          onLogged={() => undefined}
          quickFoods={quickFoods}
          themeMode={themeMode}
          visible
        />
      ) : null}
    </SafeAreaView>
  );
}

function CalorieRing({
  calories,
  themeMode,
}: {
  calories: number;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const size = 88;
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  // Decorative full ring when calories exist; empty track when zero.
  const progress = calories > 0 ? 1 : 0;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={r}
          stroke={themeMode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)"}
          strokeWidth={stroke}
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={r}
          stroke={theme.colors.primary}
          strokeDasharray={`${circ} ${circ}`}
          strokeDashoffset={circ * (1 - progress)}
          strokeLinecap="round"
          strokeWidth={stroke}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text style={{ fontFamily: F.bold, fontSize: 18, color: theme.colors.textPrimary }}>
        {calories}
      </Text>
      <Text style={{ fontFamily: F.medium, fontSize: 11, color: theme.colors.textMuted }}>cal</Text>
    </View>
  );
}

function MacroStat({
  label,
  grams,
  percent,
  color,
  styles,
}: {
  label: string;
  grams: number;
  percent: number;
  color: string;
  styles: ReturnType<typeof createStyles>;
}) {
  return (
    <View style={styles.macroStat}>
      <Text style={[styles.macroStatPct, { color }]}>
        {percent}%
      </Text>
      <Text style={styles.macroStatGrams}>{grams}g</Text>
      <Text style={styles.macroStatLabel}>{label}</Text>
    </View>
  );
}

function createStyles(themeMode: ThemeMode) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    scroll: { flex: 1 },
    content: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 24,
      gap: 18,
    },
    nameInput: {
      fontFamily: F.bold,
      fontSize: 22,
      letterSpacing: -0.4,
      color: c.textPrimary,
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    macroCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 18,
      paddingVertical: 16,
      paddingHorizontal: 16,
      borderRadius: 18,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    macroCols: {
      flex: 1,
      flexDirection: "row",
      justifyContent: "space-between",
    },
    macroStat: { alignItems: "center", gap: 2, minWidth: 56 },
    macroStatPct: { fontFamily: F.bold, fontSize: 15 },
    macroStatGrams: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    macroStatLabel: {
      fontFamily: F.medium,
      fontSize: 11,
      color: c.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.4,
    },
    section: { gap: 10 },
    sectionTitle: {
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    sectionEmpty: {
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textMuted,
      paddingVertical: 4,
    },
    itemRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    itemBody: { flex: 1, minWidth: 0, gap: 2 },
    itemName: { fontFamily: F.semiBold, fontSize: 15, color: c.textPrimary },
    itemMeta: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    itemRemove: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    addGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    addTile: {
      width: "47.5%",
      flexGrow: 1,
      minHeight: 88,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 16,
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? "rgba(255,111,34,0.28)" : "rgba(71,88,240,0.18)",
    },
    addTileText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.primary,
    },
    footer: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    saveBtn: {
      minHeight: 52,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    saveBtnDisabled: { opacity: 0.7 },
    saveBtnText: {
      fontFamily: F.bold,
      fontSize: 16,
      color: isDark ? "#080808" : c.surface,
    },
  });
}
