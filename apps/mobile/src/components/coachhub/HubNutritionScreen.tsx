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
  roundMacro,
  saveRecentParsedMeal,
  toNutritionLogInputs,
  type ParsedMeal,
  isTargetPunched,
  macroProgressRatio,
} from "../../lib/nutritionMealLogging";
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
          { paddingBottom: coachFooterInset + 64 },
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
          <View style={[s.heroCard, isDark ? s.heroCardGlow : null]}>
            <View style={s.dateStrip}>
              <Pressable
                accessibilityLabel="Previous day"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setViewDate((d) => shiftIsoDate(d, -1))}
                style={s.dateChevron}
              >
                <Ionicons color={c.textMuted} name="chevron-back" size={18} />
              </Pressable>
              <Pressable
                accessibilityLabel={`Selected date ${formatViewDateLabel(viewDate, today)}`}
                accessibilityRole="button"
                onPress={() => setViewDate(today)}
                style={[s.dateChip, isViewingToday ? s.dateChipActive : null]}
              >
                <Text style={[s.dateChipText, isViewingToday ? s.dateChipTextActive : null]}>
                  {formatViewDateLabel(viewDate, today)}
                </Text>
              </Pressable>
              <Pressable
                accessibilityLabel="Next day"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setViewDate((d) => shiftIsoDate(d, 1))}
                style={s.dateChevron}
              >
                <Ionicons color={c.textMuted} name="chevron-forward" size={18} />
              </Pressable>
              {!isViewingToday ? (
                <Pressable accessibilityRole="button" onPress={() => setViewDate(today)} style={s.todayJump}>
                  <Text style={s.todayJumpText}>Today</Text>
                </Pressable>
              ) : null}
            </View>

            <SessionTicket
              caloriesLogged={num(totals.calories)}
              caloriesTarget={num(targets.calories)}
              carbsLogged={num(totals.carbs_g)}
              carbsTarget={num(targets.carbs_g)}
              fatLogged={num(totals.fat_g)}
              fatTarget={num(targets.fat_g)}
              goalTier={targets.goal_tier}
              onEditGoals={() => setGoalsOpen(true)}
              proteinLogged={num(totals.protein_g)}
              proteinTarget={num(targets.protein_g)}
              styles={s}
              themeMode={themeMode}
              waterLogged={waterOz}
              waterTarget={waterTarget}
            />
          </View>
        ) : null}

        {showNutritionTracking && recentMeals.length > 0 ? (
          <View style={s.recentSection}>
            <Text style={s.sectionTitle}>Log again</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.recentRow}>
              {recentMeals.slice(0, 5).map((meal) => (
                <View key={meal.id} style={s.recentChip}>
                  <Pressable
                    accessibilityLabel={`Log again ${meal.name || "saved meal"}`}
                    accessibilityRole="button"
                    onPress={() => openConfirm(meal)}
                    style={s.recentChipMain}
                  >
                    <Text numberOfLines={1} style={s.recentChipTitle}>{meal.name || "Saved meal"}</Text>
                    <Text numberOfLines={1} style={s.recentChipMeta}>
                      {roundMacro(meal.totalMacros.calories)} cal
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Edit ${meal.name || "saved meal"}`}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => openEditMeal(meal)}
                    style={s.recentEditBtn}
                  >
                    <Ionicons color={c.primary} name="create-outline" size={15} />
                    <Text style={s.recentEditText}>Edit</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {showNutritionTracking ? (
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
                <Pressable
                  accessibilityLabel="Add 8 ounces of water"
                  accessibilityRole="button"
                  disabled={waterBusy}
                  onPress={() => void addWater(1)}
                  style={s.quickChip}
                >
                  <Text style={s.quickChipText}>+8 oz</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel="Add 16 ounces of water"
                  accessibilityRole="button"
                  disabled={waterBusy}
                  onPress={() => void addWater(2)}
                  style={s.quickChip}
                >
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
                {isViewingToday && appleHealth.status === "connected" ? " · Apple Health" : ""}
              </Text>
              {isViewingToday && appleHealth.status !== "connected" ? (
                <Pressable
                  accessibilityLabel="Connect Apple Health"
                  accessibilityRole="button"
                  onPress={() => void appleHealth.connect()}
                  style={s.linkChip}
                >
                  <Text style={s.linkChipText}>Connect Health</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
        ) : null}

        {showNutritionTracking && groupedLogs.length > 0 ? (
          <View style={s.logSection}>
            <Text style={s.sectionTitle}>{isViewingToday ? "Today's food" : "Food logged"}</Text>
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
          <View style={s.card}>
            <Text style={s.cardTitle}>No food logged yet</Text>
            <Text style={s.cardBody}>Copy yesterday&apos;s meals or log something new.</Text>
            <Pressable
              accessibilityLabel="Copy yesterday meals"
              accessibilityRole="button"
              disabled={copyBusy}
              onPress={() => void copyYesterdayMeals()}
              style={[s.primaryBtn, copyBusy ? s.btnDisabled : null]}
            >
              {copyBusy ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>Copy yesterday</Text>}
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

function isPunched(value: number, target: number): boolean {
  return isTargetPunched(value, target);
}

function SessionTicket({
  caloriesLogged,
  caloriesTarget,
  carbsLogged,
  carbsTarget,
  fatLogged,
  fatTarget,
  goalTier,
  onEditGoals,
  proteinLogged,
  proteinTarget,
  styles,
  themeMode,
  waterLogged,
  waterTarget,
}: {
  caloriesLogged: number;
  caloriesTarget: number;
  carbsLogged: number;
  carbsTarget: number;
  fatLogged: number;
  fatTarget: number;
  goalTier?: "cut" | "maintain" | "bulk" | null;
  onEditGoals: () => void;
  proteinLogged: number;
  proteinTarget: number;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
  waterLogged: number;
  waterTarget: number;
}) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const remaining = Math.max(0, caloriesTarget - caloriesLogged);
  const punches = [
    {
      key: "p",
      label: "P",
      sub: `${proteinLogged}/${proteinTarget}g`,
      punched: isPunched(proteinLogged, proteinTarget),
      progress: macroProgressRatio(proteinLogged, proteinTarget),
    },
    {
      key: "c",
      label: "C",
      sub: `${carbsLogged}/${carbsTarget}g`,
      punched: isPunched(carbsLogged, carbsTarget),
      progress: macroProgressRatio(carbsLogged, carbsTarget),
    },
    {
      key: "f",
      label: "F",
      sub: `${fatLogged}/${fatTarget}g`,
      punched: isPunched(fatLogged, fatTarget),
      progress: macroProgressRatio(fatLogged, fatTarget),
    },
    ...(waterTarget > 0
      ? [
          {
            key: "h2o",
            label: "H2O",
            sub: `${waterLogged}/${waterTarget} oz`,
            punched: isPunched(waterLogged, waterTarget),
            progress: macroProgressRatio(waterLogged, waterTarget),
          },
        ]
      : []),
  ];
  const punchedCount = punches.filter((p) => p.punched).length;
  const phase =
    goalTier === "cut" ? "Cut phase" : goalTier === "bulk" ? "Bulk phase" : goalTier === "maintain" ? "Maintain phase" : null;
  const allPunched = punches.length > 0 && punchedCount === punches.length;
  const progressSummary = punches
    .map((p) => `${p.label} ${Math.round(p.progress * 100)}%`)
    .join(", ");

  return (
    <View
      accessibilityLabel={`Session ticket. ${remaining} calories remaining. ${progressSummary}. ${punchedCount} of ${punches.length} punches filled.`}
      style={styles.ticket}
    >
      <View style={styles.ticketPerforation}>
        {Array.from({ length: 14 }).map((_, i) => (
          <View key={i} style={styles.ticketNotch} />
        ))}
      </View>

      <View style={styles.ticketHead}>
        <View>
          <Text style={styles.ticketEyebrow}>SESSION TICKET</Text>
          <Text style={styles.ticketBrand}>FitFo fuel pass</Text>
        </View>
        <Pressable
          accessibilityLabel="Edit nutrition goals"
          accessibilityRole="button"
          onPress={onEditGoals}
          style={styles.editGoalsBtn}
        >
          <Ionicons color={c.primary} name="options-outline" size={16} />
          <Text style={styles.editGoalsText}>Goals</Text>
        </Pressable>
      </View>

      <View style={styles.ticketBody}>
        <Text style={styles.ticketCalories}>{remaining.toLocaleString()}</Text>
        <Text style={styles.ticketCalMeta}>
          cal remaining · {caloriesLogged.toLocaleString()} / {caloriesTarget.toLocaleString()}
        </Text>
        <Text style={styles.ticketStatus}>
          {allPunched
            ? "Fully punched — session fueled"
            : `${punchedCount} of ${punches.length} punched${phase ? ` · ${phase}` : ""}`}
        </Text>
      </View>

      <View style={styles.punchRow}>
        {punches.map((punch) => (
          <View
            key={punch.key}
            accessibilityLabel={`${punch.label} ${punch.sub}, ${Math.round(punch.progress * 100)} percent`}
            style={styles.punchCell}
          >
            <View style={[styles.punchHole, punch.punched ? styles.punchHoleFilled : null]}>
              {punch.punched ? (
                <Ionicons color={themeMode === "dark" ? "#1A0A02" : c.surface} name="checkmark" size={18} />
              ) : (
                <Text style={styles.punchLabel}>{punch.label}</Text>
              )}
            </View>
            <Text style={styles.punchCaption}>{punch.label}</Text>
            <Text style={styles.punchSub}>{punch.sub}</Text>
            <View style={styles.punchTrack}>
              <View
                style={[
                  styles.punchFill,
                  { width: `${Math.round(punch.progress * 100)}%` as `${number}%` },
                  punch.punched ? styles.punchFillDone : null,
                ]}
              />
            </View>
          </View>
        ))}
      </View>

      <View style={styles.ticketStub}>
        <Text style={styles.ticketStubText}>
          {allPunched ? "ADMIT — FUELED" : "KEEP LOGGING"}
        </Text>
      </View>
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
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
    loadingText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    card: { borderRadius: COACHING_PAGE.cardRadius, padding: COACHING_PAGE.cardPad + 2, gap: 12, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.22)" : "rgba(71,88,240,0.16)", backgroundColor: c.surface, ...theme.shadows.card },
    heroCard: { borderRadius: 20, padding: 18, gap: 12, backgroundColor: isDark ? "#121212" : c.surface, borderWidth: 1, borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.2)" },
    heroCardGlow: { shadowColor: "#FF6F22", shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
    dateStrip: { flexDirection: "row", alignItems: "center", gap: 6 },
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
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    dateChipActive: { backgroundColor: isDark ? "rgba(255,111,34,0.16)" : "rgba(71,88,240,0.12)" },
    dateChipText: { fontFamily: F.bold, fontSize: 13, color: c.textMuted },
    dateChipTextActive: { color: c.primary },
    todayJump: { paddingHorizontal: 10, paddingVertical: 6 },
    todayJumpText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    recentSection: { gap: 8 },
    recentRow: { gap: 8, paddingRight: 8 },
    recentChip: {
      maxWidth: 180,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    recentChipMain: { gap: 2 },
    recentChipTitle: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    recentChipMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    recentEditBtn: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
    },
    recentEditText: { fontFamily: F.bold, fontSize: 11, color: c.primary },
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
    heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    heroEyebrow: { fontFamily: F.bold, fontSize: 10, letterSpacing: 1.4, color: c.primary },
    heroCalories: { fontFamily: F.black, fontSize: 38, lineHeight: 40, color: c.textPrimary, letterSpacing: -1.2 },
    heroTarget: { fontFamily: F.bold, fontSize: 20, color: c.textMuted },
    heroLabel: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    editGoalsBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)" },
    editGoalsText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    ticket: {
      borderRadius: 16,
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: isDark ? "rgba(255,111,34,0.45)" : "rgba(71,88,240,0.35)",
      backgroundColor: isDark ? "#101010" : c.surfaceMuted,
      padding: 14,
      gap: 14,
      overflow: "hidden",
    },
    ticketPerforation: {
      position: "absolute",
      right: -6,
      top: 18,
      bottom: 18,
      width: 12,
      justifyContent: "space-between",
    },
    ticketNotch: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: isDark ? "#080808" : c.background,
    },
    ticketHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    ticketEyebrow: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.6, color: c.primary },
    ticketBrand: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    ticketBody: { gap: 4 },
    ticketCalories: { fontFamily: F.black, fontSize: 44, lineHeight: 46, color: c.textPrimary, letterSpacing: -1.4 },
    ticketCalMeta: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    ticketStatus: { fontFamily: F.semiBold, fontSize: 13, color: c.textSecondary, marginTop: 2 },
    punchRow: { flexDirection: "row", gap: 8 },
    punchCell: { flex: 1, alignItems: "center", gap: 4 },
    punchHole: {
      width: 44,
      height: 44,
      borderRadius: 22,
      borderWidth: 2,
      borderColor: isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.16)",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.7)",
    },
    punchHoleFilled: {
      borderColor: c.primary,
      backgroundColor: c.primary,
    },
    punchLabel: { fontFamily: F.bold, fontSize: 11, color: c.textMuted },
    punchCaption: { fontFamily: F.bold, fontSize: 11, color: c.textPrimary },
    punchSub: { fontFamily: F.medium, fontSize: 10, color: c.textMuted, textAlign: "center" },
    punchTrack: {
      alignSelf: "stretch",
      height: 4,
      borderRadius: 2,
      marginTop: 2,
      overflow: "hidden",
      backgroundColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.1)",
    },
    punchFill: {
      height: "100%",
      borderRadius: 2,
      backgroundColor: isDark ? "rgba(255,111,34,0.75)" : "rgba(71,88,240,0.7)",
    },
    punchFillDone: {
      backgroundColor: c.primary,
    },
    ticketStub: {
      marginTop: 2,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      paddingTop: 10,
      alignItems: "center",
    },
    ticketStubText: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      color: c.primary,
    },
    remainingText: { fontFamily: F.semiBold, fontSize: 12, color: c.textSecondary },
    cardTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    cardBody: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textSecondary },
    errorText: { fontFamily: F.medium, fontSize: 13, color: c.error },
    logSection: { gap: 12, paddingHorizontal: 2 },
    mealGroup: { gap: 0 },
    mealGroupTitle: { fontFamily: F.bold, fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase", color: c.textMuted, marginBottom: 2 },
    sectionTitle: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary, letterSpacing: -0.3 },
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
