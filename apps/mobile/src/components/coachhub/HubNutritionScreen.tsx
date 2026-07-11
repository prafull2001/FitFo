import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Vibration,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { getTheme, type ThemeMode } from "../../theme";
import { useCoachTabBarFooterInset } from "../../lib/tabBarLayout";
import { useAppleHealth } from "../../hooks/useAppleHealth";
import {
  deleteClientNutritionLog,
  generateClientMealPlan,
  getClientNutrition,
  logClientNutrition,
  logClientNutritionBatch,
  logNutritionWater,
  syncNutritionSteps,
  updateClientNutritionTargets,
} from "../../lib/api";
import {
  buildMealFromLogEntry,
  buildMealFromPlanSlot,
  cloneMealForReuse,
  formatMacroSummary,
  loadRecentParsedMeals,
  saveRecentParsedMeal,
  toNutritionLogInputs,
  type ParsedMeal,
  macroProgressRatio,
} from "../../lib/nutritionMealLogging";
import type {
  ClientNutrition,
  NutritionLogEntry,
  NutritionMealPlanDay,
  NutritionTargets,
} from "../../types";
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

const MEAL_GROUP_ORDER = ["breakfast", "lunch", "dinner", "snack", "other"] as const;
const MEAL_GROUP_LABELS: Record<(typeof MEAL_GROUP_ORDER)[number], string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snack",
  other: "Other",
};

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function titleCase(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + deltaDays);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function weekdayKeyFromIso(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][date.getDay()] ?? "mon";
}

function formatViewDateLabel(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === shiftIsoDate(today, -1)) return "Yesterday";
  if (iso === shiftIsoDate(today, 1)) return "Tomorrow";
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function hasCoachNutritionPlan(
  planDelivery: CoachingPlanDelivery | null | undefined,
  data: ClientNutrition | null,
): boolean {
  if (data?.enabled || num(data?.targets?.calories) > 0) return true;
  if (planDelivery?.nutrition_markdown?.trim()) return true;
  const plan = planDelivery?.nutrition_plan;
  if (
    plan &&
    (num(plan.calories) > 0 ||
      num(plan.protein_g) > 0 ||
      num(plan.carbs_g) > 0 ||
      num(plan.fat_g) > 0)
  ) {
    return true;
  }
  return (data?.meal_plan?.days?.length ?? 0) > 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function lightTap() {
  try {
    Vibration.vibrate(12);
  } catch {
    // ignore
  }
}

function recomputeTotals(logs: NutritionLogEntry[]) {
  return logs.reduce(
    (acc, row) => ({
      calories: acc.calories + num(row.calories),
      protein_g: acc.protein_g + num(row.protein_g),
      carbs_g: acc.carbs_g + num(row.carbs_g),
      fat_g: acc.fat_g + num(row.fat_g),
    }),
    { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
  );
}

function groupLogsByMeal(logs: NutritionLogEntry[]) {
  const groups: Record<(typeof MEAL_GROUP_ORDER)[number], NutritionLogEntry[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snack: [],
    other: [],
  };
  for (const log of logs) {
    const key =
      log.meal_type === "breakfast" ||
      log.meal_type === "lunch" ||
      log.meal_type === "dinner" ||
      log.meal_type === "snack"
        ? log.meal_type
        : "other";
    groups[key].push(log);
  }
  return MEAL_GROUP_ORDER.filter((key) => groups[key].length > 0).map((key) => ({
    key,
    label: MEAL_GROUP_LABELS[key],
    logs: groups[key],
  }));
}

function logToInput(log: NutritionLogEntry) {
  return {
    date: log.date ?? undefined,
    meal_name: log.meal_name ?? undefined,
    meal_type: log.meal_type ?? undefined,
    food_id: log.food_id ?? undefined,
    food_name: log.food_name ?? undefined,
    portion_g: log.portion_g != null ? Number(log.portion_g) : undefined,
    portion_label: log.portion_label ?? undefined,
    calories: num(log.calories),
    protein_g: num(log.protein_g),
    carbs_g: num(log.carbs_g),
    fat_g: num(log.fat_g),
    notes: log.notes ?? undefined,
  };
}

export function HubNutritionScreen({
  accessToken,
  themeMode = "dark",
  embedded = false,
  active = true,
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
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState("mon");
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [loggingOpen, setLoggingOpen] = useState(false);
  const [waterBusy, setWaterBusy] = useState(false);
  const [viewDate, setViewDate] = useState(todayIso);
  const [recentMeals, setRecentMeals] = useState<ParsedMeal[]>([]);
  const [confirmMeal, setConfirmMeal] = useState<ParsedMeal | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [initialModalMeal, setInitialModalMeal] = useState<ParsedMeal | null>(null);
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [undoLog, setUndoLog] = useState<NutritionLogEntry | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = todayIso();
  const isViewingToday = viewDate === today;

  const load = useCallback(async (onDate?: string) => {
    const date = onDate ?? viewDate;
    try {
      setError(null);
      const result = await getClientNutrition(accessToken, { onDate: date });
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load nutrition.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, viewDate]);

  const refreshRecent = useCallback(async () => {
    setRecentMeals(await loadRecentParsedMeals(clientId));
  }, [clientId]);

  useEffect(() => {
    void load(viewDate);
  }, [load, viewDate]);

  useEffect(() => {
    if (active) {
      void load(viewDate);
      void refreshRecent();
    }
  }, [active, load, refreshRecent, viewDate]);

  useEffect(() => {
    const key = weekdayKeyFromIso(viewDate);
    const days = data?.meal_plan?.days ?? [];
    if (days.some((d) => d.day === key)) {
      setSelectedDay(key);
    }
  }, [viewDate, data?.meal_plan?.days]);

  useEffect(() => {
    if (!active || !isViewingToday || appleHealth.status !== "connected" || !appleHealth.todaySummary?.steps) {
      return;
    }
    void syncNutritionSteps(accessToken, appleHealth.todaySummary.steps, "apple_health", { date: today })
      .then(() => load(today))
      .catch(() => undefined);
  }, [accessToken, active, appleHealth.status, appleHealth.todaySummary?.steps, isViewingToday, load, today]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const targets = data?.targets ?? null;
  const totals = data?.today.totals ?? { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const logs = data?.today.logs ?? [];
  const planDays = data?.meal_plan?.days ?? [];
  const waterOz = num(data?.today.water_oz);
  const waterTarget = num(targets?.water_oz);
  const stepsToday =
    num(data?.today.steps) || (isViewingToday ? num(appleHealth.todaySummary?.steps) : 0);
  const stepsTarget = num(targets?.steps);
  const groupedLogs = useMemo(() => groupLogsByMeal(logs), [logs]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load(viewDate);
    await refreshRecent();
  };

  const addWater = async (glasses: number) => {
    setWaterBusy(true);
    const prev = data;
    setData((current) => {
      if (!current) return current;
      const nextGlasses = Math.max(0, num(current.today.water_glasses) + glasses);
      return {
        ...current,
        today: {
          ...current.today,
          water_glasses: nextGlasses,
          water_oz: nextGlasses * 8,
        },
      };
    });
    try {
      const result = await logNutritionWater(accessToken, glasses, { date: viewDate });
      lightTap();
      setData((current) =>
        current
          ? {
              ...current,
              today: {
                ...current.today,
                water_glasses: result.water.glasses,
                water_oz: result.water.oz,
              },
            }
          : current,
      );
    } catch {
      setData(prev);
    } finally {
      setWaterBusy(false);
    }
  };

  const saveGoals = async (next: NutritionTargets) => {
    const result = await updateClientNutritionTargets(accessToken, {
      calories: next.calories ?? undefined,
      protein_g: next.protein_g ?? undefined,
      carbs_g: next.carbs_g ?? undefined,
      fat_g: next.fat_g ?? undefined,
      water_oz: next.water_oz ?? undefined,
      steps: next.steps ?? undefined,
      goal_tier: next.goal_tier ?? undefined,
      maintenance_calories: next.maintenance_calories ?? undefined,
    });
    setData((current) =>
      current
        ? {
            ...current,
            targets: { ...(current.targets ?? {}), ...(result.targets ?? next) },
            enabled: true,
          }
        : current,
    );
  };

  const applyLoggedMeals = (incoming?: NutritionLogEntry | NutritionLogEntry[]) => {
    void refreshRecent();
    const rows = !incoming ? [] : Array.isArray(incoming) ? incoming : [incoming];
    if (!rows.length) {
      void load(viewDate);
      return;
    }
    const forView = rows.filter((log) => !log.date || log.date === viewDate);
    if (!forView.length) {
      void load(viewDate);
      return;
    }
    setData((current) => {
      if (!current) return current;
      const nextLogs = [...(current.today.logs ?? []), ...forView];
      return {
        ...current,
        today: { ...current.today, logs: nextLogs, totals: recomputeTotals(nextLogs) },
      };
    });
  };

  const confirmAndLogMeal = async (meal: ParsedMeal) => {
    setConfirmBusy(true);
    try {
      const cloned = cloneMealForReuse(meal);
      const payloads = toNutritionLogInputs(cloned, { date: viewDate });
      const { logs: logged } = await logClientNutritionBatch(accessToken, payloads);
      await saveRecentParsedMeal(cloned, clientId);
      lightTap();
      applyLoggedMeals(logged);
      setConfirmMeal(null);
    } catch (e) {
      Alert.alert("Could not log", e instanceof Error ? e.message : "Try again in a moment.");
    } finally {
      setConfirmBusy(false);
    }
  };

  const openConfirm = (meal: ParsedMeal) => {
    setConfirmMeal(cloneMealForReuse(meal));
  };

  const openEditMeal = (meal: ParsedMeal) => {
    setConfirmMeal(null);
    setEditingLogId(null);
    setInitialModalMeal(cloneMealForReuse(meal));
    setLoggingOpen(true);
  };

  const openEditLog = (log: NutritionLogEntry) => {
    setEditingLogId(log.id);
    setInitialModalMeal(buildMealFromLogEntry(log));
    setLoggingOpen(true);
  };

  const openLogModal = () => {
    setEditingLogId(null);
    setInitialModalMeal(null);
    setLoggingOpen(true);
  };

  const copyYesterdayMeals = async () => {
    setCopyBusy(true);
    try {
      const yesterday = shiftIsoDate(today, -1);
      const prior = await getClientNutrition(accessToken, { onDate: yesterday });
      const priorLogs = prior.today?.logs ?? [];
      if (!priorLogs.length) {
        Alert.alert("Nothing to copy", "Yesterday has no logged meals.");
        return;
      }
      const payloads = priorLogs.flatMap((entry) =>
        toNutritionLogInputs(buildMealFromLogEntry(entry), { date: today }),
      );
      const { logs: logged } = await logClientNutritionBatch(accessToken, payloads);
      for (const entry of priorLogs) {
        await saveRecentParsedMeal(buildMealFromLogEntry(entry), clientId);
      }
      lightTap();
      if (isViewingToday) applyLoggedMeals(logged);
      else await load(viewDate);
      void refreshRecent();
    } catch (e) {
      Alert.alert("Copy failed", e instanceof Error ? e.message : "Could not copy yesterday.");
    } finally {
      setCopyBusy(false);
    }
  };

  const clearUndo = () => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoLog(null);
  };

  const removeLog = async (log: NutritionLogEntry) => {
    const prev = data;
    setData((current) => {
      if (!current) return current;
      const nextLogs = (current.today.logs ?? []).filter((row) => row.id !== log.id);
      return { ...current, today: { ...current.today, logs: nextLogs, totals: recomputeTotals(nextLogs) } };
    });
    try {
      await deleteClientNutritionLog(accessToken, log.id);
      lightTap();
      clearUndo();
      setUndoLog(log);
      undoTimerRef.current = setTimeout(() => setUndoLog(null), 5000);
    } catch {
      setData(prev);
    }
  };

  const undoDelete = async () => {
    if (!undoLog) return;
    const snapshot = undoLog;
    clearUndo();
    try {
      const { log } = await logClientNutrition(accessToken, logToInput(snapshot));
      lightTap();
      applyLoggedMeals(log);
    } catch {
      Alert.alert("Could not undo", "The meal was already removed.");
    }
  };

  const generatePlan = async () => {
    const prevGeneratedAt = data?.meal_plan?.generated_at;
    setGenerating(true);
    setError(null);
    try {
      const started = await generateClientMealPlan(accessToken);
      if (started.status === "error") {
        setError(started.reason || "Could not generate meal plan.");
        return;
      }
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await sleep(2000);
        const result = await getClientNutrition(accessToken);
        setData(result);
        const nextGeneratedAt = result.meal_plan?.generated_at;
        if (nextGeneratedAt && nextGeneratedAt !== prevGeneratedAt) {
          return;
        }
        if ((result.meal_plan?.days?.length ?? 0) > 0 && !prevGeneratedAt) {
          return;
        }
      }
      setError("Meal plan is still generating — pull to refresh in a moment.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate meal plan.");
    } finally {
      setGenerating(false);
    }
  };

  const dayForStrip: NutritionMealPlanDay | null =
    planDays.find((d) => d.day === selectedDay) ?? planDays[0] ?? null;
  const hasNutritionPlan = hasCoachNutritionPlan(planDelivery, data);
  const showNutritionTracking = hasNutritionPlan && !waitingForCoach;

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
          { paddingBottom: coachFooterInset + 76 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            tintColor={c.primary}
          />
        }
        showsVerticalScrollIndicator={false}
        style={s.scroll}
      >
        <View style={s.pageHeader}>
          <Text style={s.pageTitle}>Nutrition</Text>
        </View>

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
            <Pressable
              accessibilityLabel="Retry loading nutrition"
              accessibilityRole="button"
              onPress={() => void load(viewDate)}
              style={s.primaryBtn}
            >
              <Text style={s.primaryBtnText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {!waitingForCoach && !hasNutritionPlan ? (
          <View style={s.card}>
            <Text style={s.cardTitle}>Nutrition plan coming soon</Text>
            <Text style={s.cardBody}>
              {/&/.test(coachName)
                ? `${coachName} are setting up your nutrition plan. You'll see calories, macros, and logging here once it's ready.`
                : `${coachName} is setting up your nutrition plan. You'll see calories, macros, and logging here once it's ready.`}
            </Text>
          </View>
        ) : null}

        {showNutritionTracking && targets ? (
          <NutritionSummaryCard
            caloriesLogged={num(totals.calories)}
            caloriesTarget={num(targets.calories)}
            carbsLogged={num(totals.carbs_g)}
            carbsTarget={num(targets.carbs_g)}
            fatLogged={num(totals.fat_g)}
            fatTarget={num(targets.fat_g)}
            healthConnected={appleHealth.status === "connected"}
            isViewingToday={isViewingToday}
            onAddWater16={() => void addWater(2)}
            onAddWater8={() => void addWater(1)}
            onConnectHealth={() => void appleHealth.connect()}
            onEditGoals={() => setGoalsOpen(true)}
            onNextDay={() => setViewDate((d) => shiftIsoDate(d, 1))}
            onPrevDay={() => setViewDate((d) => shiftIsoDate(d, -1))}
            onToday={() => setViewDate(today)}
            proteinLogged={num(totals.protein_g)}
            proteinTarget={num(targets.protein_g)}
            stepsTarget={stepsTarget}
            stepsToday={stepsToday}
            styles={s}
            themeMode={themeMode}
            today={today}
            viewDate={viewDate}
            viewDateLabel={formatViewDateLabel(viewDate, today)}
            waterBusy={waterBusy}
            waterLogged={waterOz}
            waterTarget={waterTarget}
          />
        ) : null}

        {showNutritionTracking && groupedLogs.length > 0 ? (
          <View style={s.logSection}>
            <Text style={s.sectionTitle}>{isViewingToday ? "Today" : "Logged"}</Text>
            {groupedLogs.map((group) => (
              <View key={group.key} style={s.mealGroup}>
                <Text style={s.mealGroupTitle}>{group.label}</Text>
                {group.logs.map((log) => (
                  <LogRow
                    key={log.id}
                    log={log}
                    onDelete={() => void removeLog(log)}
                    onPress={() => openEditLog(log)}
                    styles={s}
                    theme={theme}
                  />
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {showNutritionTracking && isViewingToday && logs.length === 0 ? (
          <View style={s.emptyRow}>
            <Text style={s.emptyText}>No food logged yet.</Text>
            <Pressable
              accessibilityLabel="Copy yesterday meals"
              accessibilityRole="button"
              disabled={copyBusy}
              onPress={() => void copyYesterdayMeals()}
            >
              <Text style={s.emptyLink}>{copyBusy ? "Copying…" : "Copy yesterday"}</Text>
            </Pressable>
          </View>
        ) : null}

        {showNutritionTracking && planDays.length > 0 ? (
          <View style={s.card}>
            <Text style={s.sectionTitle}>Your meal plan</Text>
            <View style={s.dayStrip}>
              {planDays.map((d) => {
                const isSel = (dayForStrip?.day ?? "") === d.day;
                return (
                  <Pressable
                    accessibilityLabel={`Meal plan ${DAY_LABELS[d.day] ?? d.day}`}
                    accessibilityRole="button"
                    key={d.day}
                    onPress={() => setSelectedDay(d.day)}
                    style={[s.dayChip, isSel ? s.dayChipActive : null]}
                  >
                    <Text style={[s.dayChipText, isSel ? s.dayChipTextActive : null]}>{DAY_LABELS[d.day] ?? titleCase(d.day)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {dayForStrip?.meals.map((meal) => (
              <Pressable
                accessibilityLabel={`Log ${meal.recipe?.name ?? meal.slot}`}
                accessibilityRole="button"
                key={meal.meal_id}
                onPress={() => openConfirm(buildMealFromPlanSlot(meal))}
                style={s.mealCard}
              >
                <View style={s.mealHead}>
                  <Text style={s.mealSlot}>{SLOT_LABELS[meal.slot] ?? titleCase(meal.slot)}</Text>
                  {meal.nutrition?.calories ? <Text style={s.mealCals}>{Math.round(num(meal.nutrition.calories))} cal</Text> : null}
                </View>
                <Text style={s.mealName}>{meal.recipe?.name ?? "—"}</Text>
                <Text style={s.mealLogHint}>Tap to log</Text>
              </Pressable>
            ))}
          </View>
        ) : showNutritionTracking && data?.wants_meal_plan ? (
          <View style={s.card}>
            <Text style={s.sectionTitle}>Meal plan</Text>
            <Text style={s.cardBody}>Generate a week of recipes built around your targets.</Text>
            <Pressable disabled={generating} onPress={() => void generatePlan()} style={[s.primaryBtn, generating ? s.btnDisabled : null]}>
              {generating ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>Generate meal plan</Text>}
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      {undoLog ? (
        <View style={[s.undoBar, { bottom: coachFooterInset + 56 }]}>
          <Text style={s.undoText}>Meal removed</Text>
          <Pressable accessibilityRole="button" onPress={() => void undoDelete()}>
            <Text style={s.undoAction}>Undo</Text>
          </Pressable>
        </View>
      ) : null}

      {showNutritionTracking ? (
      <View style={[s.stickyLogBar, { bottom: coachFooterInset }]}>
        <Pressable
          accessibilityLabel={isViewingToday ? "Log food" : "Log food for this day"}
          accessibilityRole="button"
          onPress={openLogModal}
          style={({ pressed }) => [s.stickyLogBtn, pressed ? s.stickyLogBtnPressed : null]}
        >
          <Ionicons color={isDark ? "#1A0A02" : c.surface} name="add" size={18} />
          <Text style={s.stickyLogBtnText}>{isViewingToday ? "Log food" : "Log for this day"}</Text>
        </Pressable>
      </View>
      ) : null}

      <NutritionGoalsSheet
        onClose={() => setGoalsOpen(false)}
        onSave={saveGoals}
        recommendedTargets={data?.recommended_targets ?? null}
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
        editingLogId={editingLogId}
        initialMeal={initialModalMeal}
        logDate={viewDate}
        onClose={() => {
          setLoggingOpen(false);
          setInitialModalMeal(null);
          setEditingLogId(null);
        }}
        onLogged={(log) => {
          if (editingLogId) {
            void refreshRecent();
            void load(viewDate);
            return;
          }
          applyLoggedMeals(log);
        }}
        quickFoods={quickFoods}
        themeMode={themeMode}
        visible={loggingOpen}
      />

      <Modal
        animationType="fade"
        onRequestClose={() => setConfirmMeal(null)}
        transparent
        visible={Boolean(confirmMeal)}
      >
        <Pressable onPress={() => setConfirmMeal(null)} style={s.confirmBackdrop}>
          <Pressable onPress={(e) => e.stopPropagation()} style={s.confirmSheet}>
            <Text style={s.confirmTitle}>{confirmMeal?.name || "Log meal"}</Text>
            <Text style={s.confirmMeta}>
              {confirmMeal ? formatMacroSummary(confirmMeal.totalMacros) : ""}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={confirmBusy}
              onPress={() => confirmMeal && void confirmAndLogMeal(confirmMeal)}
              style={[s.primaryBtn, confirmBusy ? s.btnDisabled : null]}
            >
              {confirmBusy ? (
                <ActivityIndicator color={c.surface} size="small" />
              ) : (
                <Text style={s.primaryBtnText}>{isViewingToday ? "Add to today" : "Add to this day"}</Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => confirmMeal && openEditMeal(confirmMeal)}
              style={s.secondaryBtn}
            >
              <Text style={s.secondaryBtnText}>Edit first</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setConfirmMeal(null)}>
              <Text style={s.cancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const MACRO_RING_COLORS = {
  protein: "#F87171",
  carbs: "#60A5FA",
  fat: "#FBBF24",
} as const;

function ProgressRing({
  size,
  stroke,
  progress,
  trackColor,
  fillColor,
}: {
  size: number;
  stroke: number;
  progress: number;
  trackColor: string;
  fillColor: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, progress));
  const offset = circumference * (1 - clamped);

  return (
    <Svg height={size} width={size}>
      <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={trackColor} strokeWidth={stroke} />
      <Circle
        cx={size / 2}
        cy={size / 2}
        fill="none"
        r={radius}
        stroke={fillColor}
        strokeDasharray={`${circumference} ${circumference}`}
        strokeDashoffset={offset}
        strokeLinecap="round"
        strokeWidth={stroke}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  );
}

function CalorieProgressRing({
  caloriesLogged,
  caloriesTarget,
  styles,
  themeMode,
}: {
  caloriesLogged: number;
  caloriesTarget: number;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const progress = macroProgressRatio(caloriesLogged, caloriesTarget);
  const remaining = Math.max(0, caloriesTarget - caloriesLogged);
  const size = 188;
  const stroke = 14;
  const track = theme.mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";

  return (
    <View
      accessibilityLabel={`${Math.round(progress * 100)} percent of calorie goal. ${remaining} calories remaining.`}
      style={styles.calorieRingWrap}
    >
      <View style={styles.calorieRingBox}>
        <ProgressRing
          fillColor={theme.colors.primary}
          progress={progress}
          size={size}
          stroke={stroke}
          trackColor={track}
        />
        <View style={styles.calorieRingCenter}>
          <Text style={styles.calorieRingValue}>{remaining.toLocaleString()}</Text>
          <Text style={styles.calorieRingLabel}>cal left</Text>
        </View>
      </View>
      <Text style={styles.calorieRingMeta}>
        {caloriesLogged.toLocaleString()} of {caloriesTarget.toLocaleString()} eaten
      </Text>
    </View>
  );
}

function MacroProgressRing({
  label,
  logged,
  target,
  color,
  styles,
  themeMode,
}: {
  label: string;
  logged: number;
  target: number;
  color: string;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const progress = macroProgressRatio(logged, target);
  const size = 72;
  const stroke = 7;
  const track = theme.mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)";

  return (
    <View
      accessibilityLabel={`${label} ${Math.round(logged)} of ${Math.round(target)} grams, ${Math.round(progress * 100)} percent`}
      style={styles.macroRingCell}
    >
      <View style={styles.macroRingWrap}>
        <ProgressRing fillColor={color} progress={progress} size={size} stroke={stroke} trackColor={track} />
        <Text style={styles.macroRingLetter}>{label}</Text>
      </View>
      <Text style={styles.macroRingValue}>
        {Math.round(logged)}
        <Text style={styles.macroRingTarget}>/{Math.round(target)}g</Text>
      </Text>
    </View>
  );
}

function NutritionSummaryCard({
  caloriesLogged,
  caloriesTarget,
  proteinLogged,
  proteinTarget,
  carbsLogged,
  carbsTarget,
  fatLogged,
  fatTarget,
  waterLogged,
  waterTarget,
  stepsToday,
  stepsTarget,
  viewDate,
  viewDateLabel,
  today,
  isViewingToday,
  onPrevDay,
  onNextDay,
  onToday,
  onEditGoals,
  onAddWater8,
  onAddWater16,
  waterBusy,
  onConnectHealth,
  healthConnected,
  styles,
  themeMode,
}: {
  caloriesLogged: number;
  caloriesTarget: number;
  proteinLogged: number;
  proteinTarget: number;
  carbsLogged: number;
  carbsTarget: number;
  fatLogged: number;
  fatTarget: number;
  waterLogged: number;
  waterTarget: number;
  stepsToday: number;
  stepsTarget: number;
  viewDate: string;
  viewDateLabel: string;
  today: string;
  isViewingToday: boolean;
  onPrevDay: () => void;
  onNextDay: () => void;
  onToday: () => void;
  onEditGoals: () => void;
  onAddWater8: () => void;
  onAddWater16: () => void;
  waterBusy: boolean;
  onConnectHealth: () => void;
  healthConnected: boolean;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  return (
    <View style={styles.summaryCard}>
      <View style={styles.summaryTop}>
        <View style={styles.dateStrip}>
          <Pressable accessibilityLabel="Previous day" accessibilityRole="button" hitSlop={8} onPress={onPrevDay} style={styles.dateChevron}>
            <Ionicons color={getTheme(themeMode).colors.textMuted} name="chevron-back" size={16} />
          </Pressable>
          <Pressable accessibilityLabel={`Selected date ${viewDateLabel}`} accessibilityRole="button" onPress={onToday} style={styles.dateChip}>
            <Text style={[styles.dateChipText, viewDate === today ? styles.dateChipTextActive : null]}>{viewDateLabel}</Text>
          </Pressable>
          <Pressable accessibilityLabel="Next day" accessibilityRole="button" hitSlop={8} onPress={onNextDay} style={styles.dateChevron}>
            <Ionicons color={getTheme(themeMode).colors.textMuted} name="chevron-forward" size={16} />
          </Pressable>
        </View>
        <Pressable accessibilityLabel="Edit nutrition goals" accessibilityRole="button" onPress={onEditGoals} style={styles.editGoalsBtn}>
          <Ionicons color={getTheme(themeMode).colors.primary} name="options-outline" size={15} />
        </Pressable>
      </View>

      <CalorieProgressRing
        caloriesLogged={caloriesLogged}
        caloriesTarget={caloriesTarget}
        styles={styles}
        themeMode={themeMode}
      />

      <View style={styles.macroRingRow}>
        <MacroProgressRing
          color={MACRO_RING_COLORS.protein}
          label="P"
          logged={proteinLogged}
          styles={styles}
          target={proteinTarget}
          themeMode={themeMode}
        />
        <MacroProgressRing
          color={MACRO_RING_COLORS.carbs}
          label="C"
          logged={carbsLogged}
          styles={styles}
          target={carbsTarget}
          themeMode={themeMode}
        />
        <MacroProgressRing
          color={MACRO_RING_COLORS.fat}
          label="F"
          logged={fatLogged}
          styles={styles}
          target={fatTarget}
          themeMode={themeMode}
        />
      </View>

      {isViewingToday ? (
        <View style={styles.utilityRow}>
          <Pressable accessibilityLabel="Add 8 ounces of water" accessibilityRole="button" disabled={waterBusy} onPress={onAddWater8} style={styles.utilityChip}>
            <Text style={styles.utilityChipText}>+8 oz water</Text>
          </Pressable>
          <Pressable accessibilityLabel="Add 16 ounces of water" accessibilityRole="button" disabled={waterBusy} onPress={onAddWater16} style={styles.utilityChip}>
            <Text style={styles.utilityChipText}>+16 oz</Text>
          </Pressable>
          <Text style={styles.utilityMeta}>
            {waterLogged}/{waterTarget || "—"} oz
          </Text>
          <Text style={styles.utilityMeta}>
            {stepsToday.toLocaleString()}
            {stepsTarget ? `/${stepsTarget.toLocaleString()}` : ""} steps
          </Text>
          {!healthConnected ? (
            <Pressable accessibilityLabel="Connect Apple Health" accessibilityRole="button" onPress={onConnectHealth}>
              <Text style={styles.utilityLink}>Health</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function LogRow({
  log,
  onDelete,
  onPress,
  styles,
  theme,
}: {
  log: NutritionLogEntry;
  onDelete: () => void;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const name = log.food_name || log.meal_name || "Meal";
  return (
    <Pressable
      accessibilityLabel={`Edit ${name}`}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.logRow}
    >
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={styles.logName}>{name}</Text>
        <Text style={styles.logMacros}>{num(log.calories)} cal · {num(log.protein_g)}p · {num(log.carbs_g)}c · {num(log.fat_g)}f</Text>
      </View>
      <Pressable
        accessibilityLabel={`Delete ${name}`}
        accessibilityRole="button"
        hitSlop={10}
        onPress={(e) => {
          e.stopPropagation?.();
          onDelete();
        }}
      >
        <Ionicons color={theme.colors.textMuted} name="trash-outline" size={18} />
      </Pressable>
    </Pressable>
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
    pageHeader: { paddingHorizontal: 2, marginBottom: 2 },
    pageTitle: { fontFamily: F.black, fontSize: 28, letterSpacing: -0.8, color: c.textPrimary },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
    loadingText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    card: { borderRadius: COACHING_PAGE.cardRadius, padding: COACHING_PAGE.cardPad + 2, gap: 12, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.22)" : "rgba(71,88,240,0.16)", backgroundColor: c.surface, ...theme.shadows.card },
    summaryCard: {
      borderRadius: COACHING_PAGE.cardRadius,
      padding: COACHING_PAGE.cardPad + 2,
      gap: 14,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    summaryTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    calorieRingWrap: { alignItems: "center", paddingVertical: 4 },
    calorieRingBox: { width: 188, height: 188, alignItems: "center", justifyContent: "center" },
    calorieRingCenter: { position: "absolute", alignItems: "center" },
    calorieRingValue: { fontFamily: F.black, fontSize: 34, lineHeight: 36, color: c.textPrimary, letterSpacing: -1 },
    calorieRingLabel: { fontFamily: F.semiBold, fontSize: 12, color: c.textMuted, marginTop: 2 },
    calorieRingMeta: { marginTop: 8, fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    macroRingRow: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 8 },
    macroRingCell: { alignItems: "center", gap: 6 },
    macroRingWrap: { width: 72, height: 72, alignItems: "center", justifyContent: "center" },
    macroRingLetter: {
      position: "absolute",
      fontFamily: F.bold,
      fontSize: 13,
      color: c.textSecondary,
    },
    macroRingValue: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    macroRingTarget: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    utilityRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 },
    utilityChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: isDark ? "rgba(96,165,250,0.14)" : "rgba(59,130,246,0.12)" },
    utilityChipText: { fontFamily: F.bold, fontSize: 11, color: "#60A5FA" },
    utilityMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    utilityLink: { fontFamily: F.bold, fontSize: 11, color: c.primary },
    emptyRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, paddingVertical: 4 },
    emptyText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    emptyLink: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    dateStrip: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
    dateChevron: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    dateChip: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    dateChipText: { fontFamily: F.bold, fontSize: 13, color: c.textMuted },
    dateChipTextActive: { color: c.primary },
    confirmBackdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.45)",
    },
    confirmSheet: {
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 20,
      gap: 12,
      backgroundColor: c.surface,
      paddingBottom: 28,
    },
    confirmTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    confirmMeta: { fontFamily: F.medium, fontSize: 13, color: c.textMuted, marginBottom: 4 },
    secondaryBtn: {
      minHeight: 44,
      borderRadius: COACHING_PAGE.btnRadius,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.25)",
    },
    secondaryBtnText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    cancelText: { fontFamily: F.semiBold, fontSize: 13, color: c.textMuted, textAlign: "center", paddingVertical: 6 },
    mealLogHint: { fontFamily: F.medium, fontSize: 11, color: c.primary, marginTop: 2 },
    editGoalsBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
    },
    cardTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    cardBody: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textSecondary },
    errorText: { fontFamily: F.medium, fontSize: 13, color: c.error },
    logSection: { gap: 12, paddingHorizontal: 2 },
    mealGroup: { gap: 0 },
    mealGroupTitle: { fontFamily: F.bold, fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase", color: c.textMuted, marginBottom: 2 },
    sectionTitle: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary, letterSpacing: -0.3 },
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
    undoBar: {
      position: "absolute",
      left: COACHING_PAGE.padH,
      right: COACHING_PAGE.padH,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: isDark ? "#1F1F1F" : "#1E293B",
    },
    undoText: { fontFamily: F.medium, fontSize: 13, color: "#F8FAFC" },
    undoAction: { fontFamily: F.bold, fontSize: 13, color: c.primary },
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
  });
};
