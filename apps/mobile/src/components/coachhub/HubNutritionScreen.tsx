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
import { useCoachTabBarFooterInset } from "../../lib/tabBarLayout";
import { useAppleHealth } from "../../hooks/useAppleHealth";
import {
  askNutritionAi,
  deleteClientNutritionLog,
  generateClientMealPlan,
  getClientNutrition,
  logNutritionWater,
  syncNutritionSteps,
  updateClientNutritionTargets,
} from "../../lib/api";
import type {
  ClientNutrition,
  NutritionLogEntry,
  NutritionMealPlanDay,
  NutritionTargets,
} from "../../types";
import { CoachingPageHeader } from "../coaching/CoachingPageHeader";
import { CoachPlanWaitingGate } from "../coaching/CoachPlanWaitingGate";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";
import { NutritionGoalsSheet } from "./NutritionGoalsSheet";
import type { CoachingPlanDelivery } from "../../types";
import { FoodLoggingModal } from "./FoodLoggingModal";

interface HubNutritionScreenProps {
  accessToken: string;
  themeMode?: ThemeMode;
  embedded?: boolean;
  active?: boolean;
  onOpenAiCoach?: () => void;
  waitingForCoach?: boolean;
  coachName?: string;
  clientId?: string | null;
  planDelivery?: CoachingPlanDelivery | null;
}

const DAY_LABELS: Record<string, string> = {
  mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun",
};

const SLOT_LABELS: Record<string, string> = {
  breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack",
  pre_workout: "Pre-workout", post_workout: "Post-workout",
};

const AI_PROMPTS = [
  "What should I eat after this workout?",
  "Help me hit protein with what's left today",
  "Suggest a high-protein snack",
];

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function titleCase(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function HubNutritionScreen({
  accessToken,
  themeMode = "dark",
  embedded = false,
  active = true,
  onOpenAiCoach,
  waitingForCoach = false,
  coachName = "Your coach",
  clientId = null,
  planDelivery = null,
}: HubNutritionScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const coachFooterInset = useCoachTabBarFooterInset();
  const appleHealth = useAppleHealth();

  const [data, setData] = useState<ClientNutrition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState("mon");
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [loggingOpen, setLoggingOpen] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);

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

  useEffect(() => {
    if (!active || appleHealth.status !== "connected" || !appleHealth.todaySummary?.steps) {
      return;
    }
    void syncNutritionSteps(accessToken, appleHealth.todaySummary.steps, "apple_health")
      .then(() => load())
      .catch(() => undefined);
  }, [accessToken, active, appleHealth.status, appleHealth.todaySummary?.steps, load]);

  const targets = data?.targets ?? null;
  const totals = data?.today.totals ?? { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const logs = data?.today.logs ?? [];
  const planDays = data?.meal_plan?.days ?? [];
  const waterOz = num(data?.today.water_oz);
  const waterTarget = num(targets?.water_oz);
  const stepsToday = num(data?.today.steps) || num(appleHealth.todaySummary?.steps);
  const stepsTarget = num(targets?.steps);
  const caloriePct = targets?.calories ? Math.min(1, num(totals.calories) / num(targets.calories)) : 0;

  const askAi = async (question: string) => {
    const q = question.trim();
    if (!q) return;
    setAiLoading(true);
    setAiQuestion(q);
    try {
      const res = await askNutritionAi(accessToken, q, "ask");
      if (res.mode === "ask") setAiAnswer(res.result.answer);
    } finally {
      setAiLoading(false);
    }
  };

  const addWater = async (glasses: number) => {
    setWaterBusy(true);
    try {
      await logNutritionWater(accessToken, glasses);
      await load();
    } finally {
      setWaterBusy(false);
    }
  };

  const saveGoals = async (next: NutritionTargets) => {
    await updateClientNutritionTargets(accessToken, {
      calories: next.calories ?? undefined,
      protein_g: next.protein_g ?? undefined,
      carbs_g: next.carbs_g ?? undefined,
      fat_g: next.fat_g ?? undefined,
      water_oz: next.water_oz ?? undefined,
      steps: next.steps ?? undefined,
    });
    await load();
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

  const quickFoods = [
    ...(data?.recent_foods ?? []),
    ...(data?.common_foods ?? []).filter(
      (food) => !(data?.recent_foods ?? []).some((recent) => recent.id === food.id),
    ),
  ].slice(0, 10);

  return (
    <View style={s.screen}>
      <ScrollView
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          { paddingBottom: coachFooterInset + 64 },
        ]}
        showsVerticalScrollIndicator={false}
        style={s.scroll}
      >
        <CoachingPageHeader eyebrow="Fuel your training" title="Nutrition" themeMode={themeMode} />

        {waitingForCoach ? (
          <CoachPlanWaitingGate
            clientId={clientId}
            coachName={coachName}
            planDelivery={planDelivery}
            themeMode={themeMode}
            variant="nutrition"
            waiting
          />
        ) : null}

        {error && !waitingForCoach ? (
          <View style={s.card}>
            <Text style={s.errorText}>{error}</Text>
            <Pressable onPress={() => void load()} style={s.primaryBtn}>
              <Text style={s.primaryBtnText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {targets ? (
          <View style={[s.heroCard, isDark ? s.heroCardGlow : null]}>
            <View style={s.heroTop}>
              <View>
                <Text style={s.heroEyebrow}>TODAY</Text>
                <Text style={s.heroCalories}>
                  {num(totals.calories)}
                  <Text style={s.heroTarget}> / {num(targets.calories)}</Text>
                </Text>
                <Text style={s.heroLabel}>
                  calories
                  {targets.goal_tier
                    ? ` · ${targets.goal_tier === "cut" ? "Cut" : targets.goal_tier === "bulk" ? "Bulk" : "Maintain"} phase`
                    : ""}
                </Text>
              </View>
              <Pressable onPress={() => setGoalsOpen(true)} style={s.editGoalsBtn}>
                <Ionicons color={c.primary} name="options-outline" size={16} />
                <Text style={s.editGoalsText}>Goals</Text>
              </Pressable>
            </View>

            <View style={s.ringTrack}>
              <View style={[s.ringFill, { width: `${caloriePct * 100}%` }]} />
            </View>
            <Text style={s.remainingText}>
              {Math.max(0, num(targets.calories) - num(totals.calories))} cal remaining
            </Text>

            <View style={s.macroGrid}>
              <MacroTile color={c.primary} label="Protein" styles={s} target={num(targets.protein_g)} value={num(totals.protein_g)} />
              <MacroTile color="#3B82F6" label="Carbs" styles={s} target={num(targets.carbs_g)} value={num(totals.carbs_g)} />
              <MacroTile color="#F59E0B" label="Fat" styles={s} target={num(targets.fat_g)} value={num(totals.fat_g)} />
            </View>
          </View>
        ) : !waitingForCoach ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Set up your targets</Text>
            <Text style={s.cardBody}>Complete coaching intake or tap below to customize goals manually.</Text>
            <Pressable onPress={() => setGoalsOpen(true)} style={s.primaryBtn}>
              <Text style={s.primaryBtnText}>Customize goals</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={s.card}>
          <Text style={s.sectionTitle}>Hydration & movement</Text>
          <View style={s.dualRow}>
            <View style={s.miniPanel}>
              <View style={s.miniHead}>
                <Ionicons color="#60A5FA" name="water" size={18} />
                <Text style={s.miniTitle}>Water</Text>
              </View>
              <Text style={s.miniValue}>{waterOz} oz</Text>
              <Text style={s.miniSub}>{waterTarget ? `Goal ${waterTarget} oz` : "Track intake"}</Text>
              <View style={s.quickRow}>
                <Pressable disabled={waterBusy} onPress={() => void addWater(1)} style={s.quickChip}>
                  <Text style={s.quickChipText}>+8 oz</Text>
                </Pressable>
                <Pressable disabled={waterBusy} onPress={() => void addWater(2)} style={s.quickChip}>
                  <Text style={s.quickChipText}>+16 oz</Text>
                </Pressable>
              </View>
            </View>

            <View style={s.miniPanel}>
              <View style={s.miniHead}>
                <Ionicons color={c.primary} name="footsteps" size={18} />
                <Text style={s.miniTitle}>Steps</Text>
              </View>
              <Text style={s.miniValue}>{stepsToday.toLocaleString()}</Text>
              <Text style={s.miniSub}>
                {stepsTarget ? `Goal ${stepsTarget.toLocaleString()}` : "Daily target"}
                {appleHealth.status === "connected" ? " · Apple Health" : ""}
              </Text>
              {appleHealth.status !== "connected" ? (
                <Pressable onPress={() => void appleHealth.connect()} style={s.linkChip}>
                  <Text style={s.linkChipText}>Connect Health</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>

        {logs.length > 0 ? (
          <View style={s.logSection}>
            <Text style={s.sectionTitle}>Today&apos;s food</Text>
            {logs.map((log) => (
              <LogRow
                key={log.id}
                log={log}
                onDelete={() => void deleteClientNutritionLog(accessToken, log.id).then(load)}
                styles={s}
                theme={theme}
              />
            ))}
          </View>
        ) : null}

        <View style={[s.card, s.aiCard]}>
          <View style={s.aiHead}>
            <Ionicons color={c.primary} name="sparkles" size={18} />
            <Text style={s.sectionTitle}>Nutrition coach</Text>
          </View>
          <Text style={s.cardBody}>Ask what to eat, parse a meal, or get help hitting your macros.</Text>
          <View style={s.promptRow}>
            {AI_PROMPTS.map((prompt) => (
              <Pressable key={prompt} onPress={() => void askAi(prompt)} style={s.promptChip}>
                <Text style={s.promptChipText}>{prompt}</Text>
              </Pressable>
            ))}
          </View>
          <View style={s.searchWrap}>
            <TextInput
              onChangeText={setAiQuestion}
              placeholder="Ask anything about today's nutrition…"
              placeholderTextColor={c.textMuted}
              style={s.searchInput}
              value={aiQuestion}
            />
            <Pressable disabled={aiLoading} onPress={() => void askAi(aiQuestion)} style={s.aiChip}>
              <Ionicons color={c.primary} name="arrow-up" size={16} />
            </Pressable>
          </View>
          {aiLoading ? <ActivityIndicator color={c.primary} size="small" /> : null}
          {aiAnswer ? <Text style={s.aiAnswer}>{aiAnswer}</Text> : null}
          {onOpenAiCoach ? (
            <Pressable onPress={onOpenAiCoach} style={s.secondaryBtn}>
              <Ionicons color={c.primary} name="chatbubbles-outline" size={16} />
              <Text style={s.secondaryBtnText}>Open full AI coach</Text>
            </Pressable>
          ) : null}
        </View>

        {planDays.length > 0 ? (
          <View style={s.card}>
            <Text style={s.sectionTitle}>Your meal plan</Text>
            <View style={s.dayStrip}>
              {planDays.map((d) => {
                const isSel = (dayForStrip?.day ?? "") === d.day;
                return (
                  <Pressable key={d.day} onPress={() => setSelectedDay(d.day)} style={[s.dayChip, isSel ? s.dayChipActive : null]}>
                    <Text style={[s.dayChipText, isSel ? s.dayChipTextActive : null]}>{DAY_LABELS[d.day] ?? titleCase(d.day)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {dayForStrip?.meals.map((meal) => (
              <View key={meal.meal_id} style={s.mealCard}>
                <View style={s.mealHead}>
                  <Text style={s.mealSlot}>{SLOT_LABELS[meal.slot] ?? titleCase(meal.slot)}</Text>
                  {meal.nutrition?.calories ? <Text style={s.mealCals}>{Math.round(num(meal.nutrition.calories))} cal</Text> : null}
                </View>
                <Text style={s.mealName}>{meal.recipe?.name ?? "—"}</Text>
              </View>
            ))}
          </View>
        ) : data?.wants_meal_plan ? (
          <View style={s.card}>
            <Text style={s.sectionTitle}>Meal plan</Text>
            <Text style={s.cardBody}>Generate a week of recipes built around your targets.</Text>
            <Pressable disabled={generating} onPress={() => { setGenerating(true); void generateClientMealPlan(accessToken).finally(() => { setGenerating(false); setTimeout(() => void load(), 4000); }); }} style={[s.primaryBtn, generating ? s.btnDisabled : null]}>
              {generating ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>Generate meal plan</Text>}
            </Pressable>
          </View>
        ) : null}

        <Text style={s.disclaimer}>Targets are coaching guidance, not medical nutrition advice.</Text>
      </ScrollView>

      <View style={[s.stickyLogBar, { bottom: coachFooterInset }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setLoggingOpen(true)}
          style={({ pressed }) => [s.stickyLogBtn, pressed ? s.stickyLogBtnPressed : null]}
        >
          <Ionicons color={isDark ? "#1A0A02" : c.surface} name="add" size={18} />
          <Text style={s.stickyLogBtnText}>Log food</Text>
        </Pressable>
      </View>

      <NutritionGoalsSheet
        onClose={() => setGoalsOpen(false)}
        onSave={saveGoals}
        targets={
          targets ?? {
            calories: 2200,
            protein_g: 150,
            carbs_g: 220,
            fat_g: 70,
            water_oz: 100,
            steps: 8000,
          }
        }
        themeMode={themeMode}
        visible={goalsOpen}
      />
      <FoodLoggingModal
        accessToken={accessToken}
        clientId={clientId}
        commonFoods={data?.common_foods ?? []}
        onClose={() => setLoggingOpen(false)}
        onLogged={load}
        quickFoods={quickFoods}
        themeMode={themeMode}
        visible={loggingOpen}
      />
    </View>
  );
}

function MacroTile({ label, value, target, color, styles }: { label: string; value: number; target: number; color: string; styles: ReturnType<typeof createStyles> }) {
  const pct = target > 0 ? Math.min(1, value / target) : 0;
  return (
    <View style={styles.macroTile}>
      <Text style={styles.macroTileLabel}>{label}</Text>
      <Text style={styles.macroTileValue}>{value}g</Text>
      <Text style={styles.macroTileTarget}>/{target}g</Text>
      <View style={styles.macroTileTrack}>
        <View style={[styles.macroTileFill, { width: `${pct * 100}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function LogRow({ log, onDelete, styles, theme }: { log: NutritionLogEntry; onDelete: () => void; styles: ReturnType<typeof createStyles>; theme: ReturnType<typeof getTheme> }) {
  const name = log.meal_name || log.food_name || "Meal";
  return (
    <View style={styles.logRow}>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={styles.logName}>{name}</Text>
        <Text style={styles.logMacros}>{num(log.calories)} cal · {num(log.protein_g)}p · {num(log.carbs_g)}c · {num(log.fat_g)}f</Text>
      </View>
      <Pressable hitSlop={10} onPress={onDelete}>
        <Ionicons color={theme.colors.textMuted} name="trash-outline" size={18} />
      </Pressable>
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  return StyleSheet.create({
    screen: { flex: 1 },
    scroll: { flex: 1 },
    content: { paddingHorizontal: COACHING_PAGE.padH, paddingTop: COACHING_PAGE.padTop, gap: COACHING_PAGE.gap },
    contentEmbedded: { paddingTop: 18 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
    loadingText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    card: { borderRadius: COACHING_PAGE.cardRadius, padding: COACHING_PAGE.cardPad + 2, gap: 12, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.22)" : "rgba(71,88,240,0.16)", backgroundColor: c.surface, ...theme.shadows.card },
    heroCard: { borderRadius: 20, padding: 18, gap: 12, backgroundColor: isDark ? "#121212" : c.surface, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.2)" },
    heroCardGlow: { shadowColor: "#FF6F22", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
    heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    heroEyebrow: { fontFamily: F.bold, fontSize: 10, letterSpacing: 1.4, color: c.primary },
    heroCalories: { fontFamily: F.black, fontSize: 38, lineHeight: 40, color: c.textPrimary, letterSpacing: -1.2 },
    heroTarget: { fontFamily: F.bold, fontSize: 20, color: c.textMuted },
    heroLabel: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    editGoalsBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)" },
    editGoalsText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    ringTrack: { height: 10, borderRadius: 999, overflow: "hidden", backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)" },
    ringFill: { height: "100%", borderRadius: 999, backgroundColor: c.primary },
    remainingText: { fontFamily: F.semiBold, fontSize: 12, color: c.textSecondary },
    macroGrid: { flexDirection: "row", gap: 8 },
    macroTile: { flex: 1, borderRadius: 14, padding: 10, gap: 2, backgroundColor: isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.04)" },
    macroTileLabel: { fontFamily: F.bold, fontSize: 10, color: c.textMuted, letterSpacing: 0.6 },
    macroTileValue: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    macroTileTarget: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    macroTileTrack: { height: 4, borderRadius: 999, overflow: "hidden", backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.07)", marginTop: 4 },
    macroTileFill: { height: "100%", borderRadius: 999 },
    cardTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    cardBody: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textSecondary },
    errorText: { fontFamily: F.medium, fontSize: 13, color: c.error },
    logSection: { gap: 8, paddingHorizontal: 2 },
    sectionTitle: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary, letterSpacing: -0.3 },
    aiCard: { borderColor: isDark ? "rgba(255,111,34,0.4)" : "rgba(71,88,240,0.25)" },
    aiHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    promptRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    promptChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: c.surfaceMuted },
    promptChipText: { fontFamily: F.medium, fontSize: 12, color: c.textSecondary },
    aiAnswer: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: c.textPrimary },
    searchWrap: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, paddingHorizontal: 10, minHeight: 44, backgroundColor: c.surfaceMuted },
    searchInput: { flex: 1, fontFamily: F.medium, fontSize: 14, color: c.textPrimary, paddingVertical: 8 },
    aiChip: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.1)" },
    secondaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 12, paddingVertical: 10, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.2)" },
    secondaryBtnText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    dualRow: { flexDirection: "row", gap: 10 },
    miniPanel: { flex: 1, borderRadius: 14, padding: 12, gap: 4, backgroundColor: c.surfaceMuted },
    miniHead: { flexDirection: "row", alignItems: "center", gap: 6 },
    miniTitle: { fontFamily: F.bold, fontSize: 12, color: c.textPrimary },
    miniValue: { fontFamily: F.black, fontSize: 24, color: c.textPrimary, letterSpacing: -0.5 },
    miniSub: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    quickRow: { flexDirection: "row", gap: 6, marginTop: 6 },
    quickChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: isDark ? "rgba(96,165,250,0.14)" : "rgba(59,130,246,0.12)" },
    quickChipText: { fontFamily: F.bold, fontSize: 11, color: "#60A5FA" },
    linkChip: { marginTop: 6, alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)" },
    linkChipText: { fontFamily: F.bold, fontSize: 11, color: c.primary },
    primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: COACHING_PAGE.btnRadius, paddingHorizontal: 12, paddingVertical: 11, backgroundColor: c.primary },
    primaryBtnText: { fontFamily: F.bold, fontSize: 13, color: c.surface },
    btnDisabled: { opacity: 0.5 },
    stickyLogBar: {
      position: "absolute",
      left: COACHING_PAGE.padH,
      right: COACHING_PAGE.padH,
    },
    stickyLogBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      height: 48,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.primary,
    },
    stickyLogBtnPressed: { opacity: 0.9 },
    stickyLogBtnText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: isDark ? "#1A0A02" : c.surface,
    },
    logRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.borderSoft },
    logName: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    logMacros: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 1 },
    dayStrip: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    dayChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)" },
    dayChipActive: { backgroundColor: c.primary },
    dayChipText: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    dayChipTextActive: { color: c.surface },
    mealCard: { borderRadius: 12, padding: 11, gap: 3, backgroundColor: c.surfaceMuted },
    mealHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    mealSlot: { fontFamily: F.bold, fontSize: 10, letterSpacing: 0.8, textTransform: "uppercase", color: c.primary },
    mealCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    mealName: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    disclaimer: { fontFamily: F.medium, fontSize: 11, lineHeight: 15, color: c.textMuted, textAlign: "center", paddingHorizontal: 16, marginTop: 4 },
  });
};
