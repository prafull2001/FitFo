import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useTabBarScrollPadding } from "../../lib/tabBarLayout";
import {
  deleteClientNutritionLog,
  generateClientMealPlan,
  getClientNutrition,
  logClientNutrition,
  type NutritionLogInput,
} from "../../lib/api";
import type {
  ClientNutrition,
  NutritionLogEntry,
  NutritionMealPlanDay,
} from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";

interface HubNutritionScreenProps {
  accessToken: string;
  themeMode?: ThemeMode;
  /** Hides the standalone header padding when rendered as a coaching tab. */
  embedded?: boolean;
  /** Whether this tab is currently visible (drives refresh on focus). */
  active?: boolean;
}

const DAY_LABELS: Record<string, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const SLOT_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
  pre_workout: "Pre-workout",
  post_workout: "Post-workout",
};

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

interface DraftLog {
  meal_name: string;
  calories: string;
  protein_g: string;
  carbs_g: string;
  fat_g: string;
}

const EMPTY_DRAFT: DraftLog = {
  meal_name: "",
  calories: "",
  protein_g: "",
  carbs_g: "",
  fat_g: "",
};

export function HubNutritionScreen({
  accessToken,
  themeMode = "dark",
  embedded = false,
  active = true,
}: HubNutritionScreenProps) {
  const theme = getTheme(themeMode);
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const c = theme.colors;
  const tabBarScrollPad = useTabBarScrollPadding();

  const [data, setData] = useState<ClientNutrition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string>("mon");
  const [logging, setLogging] = useState(false);
  const [draft, setDraft] = useState<DraftLog>(EMPTY_DRAFT);
  const [submitting, setSubmitting] = useState(false);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const result = await getClientNutrition(accessToken);
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load nutrition.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const targets = data?.targets ?? null;
  const totals = data?.today.totals ?? { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const logs = data?.today.logs ?? [];
  const planDays = data?.meal_plan?.days ?? [];

  const submitLog = async () => {
    const entry: NutritionLogInput = {
      meal_name: draft.meal_name.trim() || undefined,
      calories: draft.calories ? Math.round(num(draft.calories)) : undefined,
      protein_g: draft.protein_g ? Math.round(num(draft.protein_g)) : undefined,
      carbs_g: draft.carbs_g ? Math.round(num(draft.carbs_g)) : undefined,
      fat_g: draft.fat_g ? Math.round(num(draft.fat_g)) : undefined,
    };
    if (!entry.meal_name && !entry.calories && !entry.protein_g) {
      return;
    }
    setSubmitting(true);
    try {
      await logClientNutrition(accessToken, entry);
      setDraft(EMPTY_DRAFT);
      setLogging(false);
      await load();
    } catch {
      // keep the form open so the user can retry
    } finally {
      setSubmitting(false);
    }
  };

  const removeLog = async (id: string) => {
    try {
      await deleteClientNutritionLog(accessToken, id);
      await load();
    } catch {
      // no-op; the list refreshes on next load
    }
  };

  const generatePlan = async () => {
    setGenerating(true);
    try {
      await generateClientMealPlan(accessToken);
      // The plan generates in the background; poll a couple of times.
      setTimeout(() => void load(), 4000);
    } catch {
      // ignore
    } finally {
      setGenerating(false);
    }
  };

  const dayForStrip: NutritionMealPlanDay | null =
    planDays.find((d) => d.day === selectedDay) ?? planDays[0] ?? null;

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={c.primary} />
        <Text style={s.loadingText}>Loading nutrition…</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={s.scroll}
      contentContainerStyle={[
        s.content,
        embedded ? s.contentEmbedded : null,
        { paddingBottom: tabBarScrollPad },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <CoachingPageHeader eyebrow="Your coaching" title="Nutrition" themeMode={themeMode} />

      {error ? (
        <View style={s.card}>
          <Text style={s.errorText}>{error}</Text>
          <Pressable onPress={() => void load()} style={s.primaryBtn}>
            <Text style={s.primaryBtnText}>Try again</Text>
          </Pressable>
        </View>
      ) : null}

      {targets ? (
        <View style={s.card}>
          <View style={s.calorieRow}>
            <View>
              <Text style={s.calorieValue}>
                {num(totals.calories)}
                <Text style={s.calorieTarget}> / {num(targets.calories)}</Text>
              </Text>
              <Text style={s.calorieLabel}>Calories today</Text>
            </View>
            <View style={s.caloriePill}>
              <Text style={s.caloriePillText}>
                {Math.max(0, num(targets.calories) - num(totals.calories))} left
              </Text>
            </View>
          </View>

          <MacroBar
            label="Protein"
            value={num(totals.protein_g)}
            target={num(targets.protein_g)}
            unit="g"
            color={c.primary}
            styles={s}
          />
          <MacroBar
            label="Carbs"
            value={num(totals.carbs_g)}
            target={num(targets.carbs_g)}
            unit="g"
            color="#3B82F6"
            styles={s}
          />
          <MacroBar
            label="Fat"
            value={num(totals.fat_g)}
            target={num(targets.fat_g)}
            unit="g"
            color="#F59E0B"
            styles={s}
          />

          {targets.water_oz || targets.steps ? (
            <View style={s.metaRow}>
              {targets.water_oz ? (
                <View style={s.metaCell}>
                  <Ionicons name="water-outline" size={15} color={c.textMuted} />
                  <Text style={s.metaText}>{num(targets.water_oz)} oz water</Text>
                </View>
              ) : null}
              {targets.steps ? (
                <View style={s.metaCell}>
                  <Ionicons name="footsteps-outline" size={15} color={c.textMuted} />
                  <Text style={s.metaText}>{num(targets.steps)} steps</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={s.card}>
          <Text style={s.cardTitle}>No targets yet</Text>
          <Text style={s.cardBody}>
            Complete your coaching questionnaire and your daily targets will appear here.
          </Text>
        </View>
      )}

      {/* Log meal */}
      <View style={s.card}>
        <View style={s.sectionHeadRow}>
          <Text style={s.sectionTitle}>Today&apos;s meals</Text>
          <Pressable
            onPress={() => setLogging((v) => !v)}
            style={s.addBtn}
            accessibilityRole="button"
          >
            <Ionicons name={logging ? "close" : "add"} size={16} color={c.primary} />
            <Text style={s.addBtnText}>{logging ? "Cancel" : "Log meal"}</Text>
          </Pressable>
        </View>

        {logging ? (
          <View style={s.logForm}>
            <TextInput
              style={s.input}
              placeholder="Meal name (e.g. Chicken & rice)"
              placeholderTextColor={c.textMuted}
              value={draft.meal_name}
              onChangeText={(t) => setDraft((d) => ({ ...d, meal_name: t }))}
            />
            <View style={s.macroInputRow}>
              <MacroInput
                label="Cal"
                value={draft.calories}
                onChange={(t) => setDraft((d) => ({ ...d, calories: t }))}
                styles={s}
                placeholderColor={c.textMuted}
              />
              <MacroInput
                label="Protein"
                value={draft.protein_g}
                onChange={(t) => setDraft((d) => ({ ...d, protein_g: t }))}
                styles={s}
                placeholderColor={c.textMuted}
              />
              <MacroInput
                label="Carbs"
                value={draft.carbs_g}
                onChange={(t) => setDraft((d) => ({ ...d, carbs_g: t }))}
                styles={s}
                placeholderColor={c.textMuted}
              />
              <MacroInput
                label="Fat"
                value={draft.fat_g}
                onChange={(t) => setDraft((d) => ({ ...d, fat_g: t }))}
                styles={s}
                placeholderColor={c.textMuted}
              />
            </View>
            <Pressable
              onPress={() => void submitLog()}
              disabled={submitting}
              style={[s.primaryBtn, submitting ? s.btnDisabled : null]}
            >
              {submitting ? (
                <ActivityIndicator color={c.surface} size="small" />
              ) : (
                <Text style={s.primaryBtnText}>Add to today</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {logs.length === 0 && !logging ? (
          <Text style={s.cardBody}>Nothing logged yet today.</Text>
        ) : null}

        {logs.map((log) => (
          <LogRow key={log.id} log={log} onDelete={() => void removeLog(log.id)} styles={s} theme={theme} />
        ))}
      </View>

      {/* Meal plan */}
      {planDays.length > 0 ? (
        <View style={s.card}>
          <Text style={s.sectionTitle}>Your meal plan</Text>
          <View style={s.dayStrip}>
            {planDays.map((d) => {
              const isSel = (dayForStrip?.day ?? "") === d.day;
              return (
                <Pressable
                  key={d.day}
                  onPress={() => setSelectedDay(d.day)}
                  style={[s.dayChip, isSel ? s.dayChipActive : null]}
                >
                  <Text style={[s.dayChipText, isSel ? s.dayChipTextActive : null]}>
                    {DAY_LABELS[d.day] ?? titleCase(d.day)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {dayForStrip?.meals.map((meal) => (
            <View key={meal.meal_id} style={s.mealCard}>
              <View style={s.mealHead}>
                <Text style={s.mealSlot}>{SLOT_LABELS[meal.slot] ?? titleCase(meal.slot)}</Text>
                {meal.nutrition?.calories ? (
                  <Text style={s.mealCals}>{Math.round(num(meal.nutrition.calories))} cal</Text>
                ) : null}
              </View>
              <Text style={s.mealName}>{meal.recipe?.name ?? "—"}</Text>
              {meal.nutrition ? (
                <Text style={s.mealMacros}>
                  {Math.round(num(meal.nutrition.protein_g))}p · {Math.round(num(meal.nutrition.carbs_g))}c ·{" "}
                  {Math.round(num(meal.nutrition.fat_g))}f
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : data?.wants_meal_plan ? (
        <View style={s.card}>
          <Text style={s.sectionTitle}>Meal plan</Text>
          <Text style={s.cardBody}>
            Generate a week of recipes built around your targets and food preferences.
          </Text>
          <Pressable
            onPress={() => void generatePlan()}
            disabled={generating}
            style={[s.primaryBtn, generating ? s.btnDisabled : null]}
          >
            {generating ? (
              <ActivityIndicator color={c.surface} size="small" />
            ) : (
              <Text style={s.primaryBtnText}>Generate meal plan</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      <Text style={s.disclaimer}>
        These are starting targets for coaching, not medical nutrition advice.
      </Text>
    </ScrollView>
  );
}

function MacroBar({
  label,
  value,
  target,
  unit,
  color,
  styles,
}: {
  label: string;
  value: number;
  target: number;
  unit: string;
  color: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const pct = target > 0 ? Math.min(1, value / target) : 0;
  return (
    <View style={styles.macroBarWrap}>
      <View style={styles.macroBarLabelRow}>
        <Text style={styles.macroBarLabel}>{label}</Text>
        <Text style={styles.macroBarValue}>
          {value} / {target}
          {unit}
        </Text>
      </View>
      <View style={styles.macroTrack}>
        <View style={[styles.macroFill, { width: `${pct * 100}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function MacroInput({
  label,
  value,
  onChange,
  styles,
  placeholderColor,
}: {
  label: string;
  value: string;
  onChange: (t: string) => void;
  styles: ReturnType<typeof createStyles>;
  placeholderColor: string;
}) {
  return (
    <View style={styles.macroInputCell}>
      <Text style={styles.macroInputLabel}>{label}</Text>
      <TextInput
        style={styles.macroInput}
        placeholder="0"
        placeholderTextColor={placeholderColor}
        keyboardType="numeric"
        value={value}
        onChangeText={onChange}
      />
    </View>
  );
}

function LogRow({
  log,
  onDelete,
  styles,
  theme,
}: {
  log: NutritionLogEntry;
  onDelete: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const name = log.meal_name || log.food_name || "Meal";
  return (
    <View style={styles.logRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.logName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.logMacros}>
          {num(log.calories)} cal · {num(log.protein_g)}p · {num(log.carbs_g)}c · {num(log.fat_g)}f
        </Text>
      </View>
      <Pressable onPress={onDelete} hitSlop={10} accessibilityRole="button" accessibilityLabel="Delete log">
        <Ionicons name="trash-outline" size={18} color={theme.colors.textMuted} />
      </Pressable>
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  return StyleSheet.create({
    scroll: { flex: 1 },
    content: {
      paddingHorizontal: COACHING_PAGE.padH,
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
    },
    contentEmbedded: { paddingTop: 18 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
    loadingText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    card: {
      borderRadius: COACHING_PAGE.cardRadius,
      padding: COACHING_PAGE.cardPad + 2,
      gap: 12,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.32)" : "rgba(71,88,240,0.20)",
      backgroundColor: c.surface,
      ...theme.shadows.card,
    },
    cardTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary, letterSpacing: -0.4 },
    cardBody: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textSecondary },
    errorText: { fontFamily: F.medium, fontSize: 13, color: c.error },
    calorieRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    calorieValue: { fontFamily: F.bold, fontSize: 30, color: c.textPrimary, letterSpacing: -1 },
    calorieTarget: { fontFamily: F.bold, fontSize: 18, color: c.textMuted },
    calorieLabel: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 2,
    },
    caloriePill: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    caloriePillText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    macroBarWrap: { gap: 5 },
    macroBarLabelRow: { flexDirection: "row", justifyContent: "space-between" },
    macroBarLabel: { fontFamily: F.bold, fontSize: 12, color: c.textPrimary },
    macroBarValue: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    macroTrack: {
      height: 7,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)",
    },
    macroFill: { height: "100%", borderRadius: 999 },
    metaRow: { flexDirection: "row", gap: 16, marginTop: 2 },
    metaCell: { flexDirection: "row", alignItems: "center", gap: 5 },
    metaText: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    sectionHeadRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    sectionTitle: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary, letterSpacing: -0.3 },
    addBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
    addBtnText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    logForm: { gap: 10 },
    input: {
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontFamily: F.medium,
      fontSize: 14,
    },
    macroInputRow: { flexDirection: "row", gap: 8 },
    macroInputCell: { flex: 1, gap: 4 },
    macroInputLabel: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    macroInput: {
      borderRadius: 8,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 8,
      paddingVertical: 8,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "center",
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      borderRadius: COACHING_PAGE.btnRadius,
      paddingHorizontal: 12,
      paddingVertical: 11,
      backgroundColor: c.primary,
    },
    primaryBtnText: { fontFamily: F.bold, fontSize: 13, color: c.surface },
    btnDisabled: { opacity: 0.5 },
    logRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 9,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
    },
    logName: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    logMacros: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 1 },
    dayStrip: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    dayChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    dayChipActive: { backgroundColor: c.primary },
    dayChipText: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    dayChipTextActive: { color: c.surface },
    mealCard: {
      borderRadius: 12,
      padding: 11,
      gap: 3,
      backgroundColor: c.surfaceMuted,
    },
    mealHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    mealSlot: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: c.primary,
    },
    mealCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    mealName: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    mealMacros: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    disclaimer: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: c.textMuted,
      textAlign: "center",
      paddingHorizontal: 16,
      marginTop: 4,
    },
  });
};
