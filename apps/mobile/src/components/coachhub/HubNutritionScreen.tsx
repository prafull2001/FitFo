import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { hapticLightTap } from "../../lib/haptics";
import Svg, { Circle } from "react-native-svg";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import { useScreenBottomInset, useScreenTopInset, FitFoModal } from "../../lib/appInsets";
import { getTheme, type ThemeMode } from "../../theme";
import { useAppleHealth } from "../../hooks/useAppleHealth";
import {
  deleteClientNutritionLog,
  getClientNutrition,
  logClientNutrition,
  logClientNutritionBatch,
  rerollClientNutritionMeal,
  syncNutritionSteps,
  updateClientNutritionTargets,
  type NutritionTargetsInput,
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
  NutritionMealPlanMeal,
  NutritionTargets,
} from "../../types";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";
import { PresaleLaunchCountdown } from "../coaching/PresaleLaunchCountdown";
import { NutritionGoalsSheet } from "./NutritionGoalsSheet";
import { NutritionMealDetailsSheet } from "./NutritionMealDetailsSheet";
import type { CoachingPlanDelivery } from "../../types";
import {
  FoodLoggingModal,
  type FoodLoggingInitialMode,
} from "./FoodLoggingModal";
import { AddFoodSheet } from "./AddFoodSheet";
import {
  NutritionFabMenu,
  type NutritionFabAction,
} from "./NutritionFabMenu";

/** Visual gap above the home indicator (standalone) or coaching nav edge (embedded). */
const FAB_GAP = 28;
const FAB_SIZE = 60;

interface HubNutritionScreenProps {
  accessToken: string;
  themeMode?: ThemeMode;
  embedded?: boolean;
  active?: boolean;
  clientId?: string | null;
  planDelivery?: CoachingPlanDelivery | null;
  presalePreview?: boolean;
  presaleLaunchAt?: string | null;
  coachName?: string | null;
  /** FitFo Pro self-serve Fuel vs coached athlete Fuel (same UI, quieter copy). */
  experience?: "coaching" | "pro";
  /** When set, show a top back control (hub quick-access page). */
  onBack?: () => void;
}

const SLOT_LABELS: Record<string, string> = {
  breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack",
  pre_workout: "Pre-workout", post_workout: "Post-workout",
};

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

type SuggestedMealRef = {
  day: string;
  index: number;
  mealId: string;
  slot: string;
};

function weekdayKeyFromIso(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return WEEKDAY_KEYS[new Date().getDay()];
  return WEEKDAY_KEYS[new Date(y, m - 1, d).getDay()];
}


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

function formatViewDateLabel(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === shiftIsoDate(today, -1)) return "Yesterday";
  if (iso === shiftIsoDate(today, 1)) return "Tomorrow";
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

function formatLogTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const DEFAULT_TARGETS: NutritionTargets = {
  calories: 2200,
  protein_g: 150,
  carbs_g: 220,
  fat_g: 70,
  water_oz: 100,
  steps: 8000,
};

function resolveDisplayTargets(data: ClientNutrition | null): {
  targets: NutritionTargets;
  estimated: boolean;
} {
  const persisted = data?.targets;
  if (persisted && num(persisted.calories) > 0) {
    return { targets: persisted, estimated: false };
  }

  const recommended = data?.recommended_targets;
  const fromIntake =
    recommended?.maintain ?? recommended?.cut ?? recommended?.bulk ?? null;
  if (fromIntake && num(fromIntake.calories) > 0) {
    return {
      targets: { ...DEFAULT_TARGETS, ...fromIntake },
      estimated: true,
    };
  }

  return { targets: DEFAULT_TARGETS, estimated: true };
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

function lightTap() {
  hapticLightTap();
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
  clientId = null,
  planDelivery = null,
  presalePreview = false,
  presaleLaunchAt = null,
  coachName = null,
  experience = "coaching",
  onBack,
}: HubNutritionScreenProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const appleHealth = useAppleHealth();
  const isProExperience = experience === "pro";
  const isStandalone = Boolean(onBack) && !embedded;
  const standaloneTopInset = useScreenTopInset(isStandalone ? 8 : 0);
  const screenBottomInset = useScreenBottomInset(FAB_GAP);
  // Standalone hub Fuel sits above the home indicator; embedded Fuel sits in a
  // pane already above CoachingBottomNav. Keep the FAB fixed, just raised.
  const fabBottom = isStandalone ? screenBottomInset : FAB_GAP;
  // In-screen overlay — same coordinate space as the FAB.
  const menuActionsBottom = fabBottom + FAB_SIZE + 14;

  const [data, setData] = useState<ClientNutrition | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [loggingOpen, setLoggingOpen] = useState(false);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const [addFoodSheetOpen, setAddFoodSheetOpen] = useState(false);
  const [loggingInitialMode, setLoggingInitialMode] =
    useState<FoodLoggingInitialMode | null>(null);
  const [viewDate, setViewDate] = useState(() => todayIso());
  const [recentMeals, setRecentMeals] = useState<ParsedMeal[]>([]);
  const [confirmMeal, setConfirmMeal] = useState<ParsedMeal | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [selectedSuggestedMeal, setSelectedSuggestedMeal] = useState<SuggestedMealRef | null>(null);
  const [rerollingSuggestedMeal, setRerollingSuggestedMeal] = useState(false);
  const [initialModalMeal, setInitialModalMeal] = useState<ParsedMeal | null>(null);
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [undoLog, setUndoLog] = useState<NutritionLogEntry | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedStepsRef = useRef<{ date: string; steps: number } | null>(null);

  const today = todayIso();
  const isViewingToday = viewDate === today;

  const load = useCallback(async (onDate?: string) => {
    if (!accessToken) {
      setError("Sign in again to load Fuel.");
      setLoading(false);
      setRefreshing(false);
      return;
    }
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
    const healthSteps = appleHealth.todaySummary?.steps;
    if (
      !accessToken ||
      !active ||
      !isViewingToday ||
      appleHealth.status !== "connected" ||
      healthSteps == null ||
      !Number.isFinite(healthSteps)
    ) {
      return;
    }

    const previous = lastSyncedStepsRef.current;
    if (previous?.date === today && previous.steps === healthSteps) {
      return;
    }

    const timer = setTimeout(() => {
      void syncNutritionSteps(accessToken, healthSteps, "apple_health", { date: today })
        .then(() => {
          lastSyncedStepsRef.current = { date: today, steps: healthSteps };
          return load(today);
        })
        .catch(() => undefined);
    }, 2_000);

    return () => clearTimeout(timer);
  }, [
    accessToken,
    active,
    appleHealth.status,
    appleHealth.todaySummary?.steps,
    isViewingToday,
    load,
    today,
  ]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const { targets: displayTargets, estimated: targetsAreEstimated } = useMemo(
    () => resolveDisplayTargets(data),
    [data],
  );
  const totals = data?.today?.totals ?? { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const logs = Array.isArray(data?.today?.logs) ? data.today.logs : [];
  const planDays = Array.isArray(data?.meal_plan?.days) ? data.meal_plan.days : [];
  const hasNutritionPlan = hasCoachNutritionPlan(planDelivery, data);
  const showNutritionTracking = !loading && !error;

  const onRefresh = async () => {
    setRefreshing(true);
    await load(viewDate);
    await refreshRecent();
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
      const nextLogs = [...(current.today?.logs ?? []), ...forView];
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
    setLoggingInitialMode(null);
    setInitialModalMeal(cloneMealForReuse(meal));
    setLoggingOpen(true);
  };

  const openEditLog = (log: NutritionLogEntry) => {
    setEditingLogId(log.id);
    setLoggingInitialMode(null);
    setInitialModalMeal(buildMealFromLogEntry(log));
    setLoggingOpen(true);
  };

  const openLogModal = (mode: FoodLoggingInitialMode | null = null) => {
    setEditingLogId(null);
    setInitialModalMeal(null);
    setLoggingInitialMode(mode);
    setLoggingOpen(true);
  };

  const openFabMenu = () => {
    lightTap();
    setFabMenuOpen((open) => !open);
  };

  const openAddFoodSheet = () => {
    lightTap();
    setAddFoodSheetOpen(true);
  };

  useEffect(() => {
    if (!active && fabMenuOpen) {
      setFabMenuOpen(false);
    }
    if (!active && addFoodSheetOpen) {
      setAddFoodSheetOpen(false);
    }
  }, [active, addFoodSheetOpen, fabMenuOpen]);

  const handleFabAction = (action: NutritionFabAction) => {
    setFabMenuOpen(false);
    setAddFoodSheetOpen(false);
    openLogModal(action);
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
      const nextLogs = (current.today?.logs ?? []).filter((row) => row.id !== log.id);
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

  const todayPlanDay: NutritionMealPlanDay | null =
    planDays.find((d) => d.day === weekdayKeyFromIso(viewDate)) ?? null;
  const todayPlanMeals = Array.isArray(todayPlanDay?.meals) ? todayPlanDay.meals : [];
  const selectedSuggestedMealValue = useMemo<NutritionMealPlanMeal | null>(() => {
    if (!selectedSuggestedMeal) return null;
    const day = planDays.find((candidate) => candidate.day === selectedSuggestedMeal.day);
    if (!day) return null;
    const byId = day.meals.find((meal) => meal.meal_id === selectedSuggestedMeal.mealId);
    if (byId) return byId;
    const byIndex = day.meals[selectedSuggestedMeal.index];
    return byIndex?.slot === selectedSuggestedMeal.slot ? byIndex : null;
  }, [planDays, selectedSuggestedMeal]);

  const openSuggestedMeal = (meal: NutritionMealPlanMeal, index: number) => {
    setSelectedSuggestedMeal({
      day: todayPlanDay?.day ?? weekdayKeyFromIso(viewDate),
      index,
      mealId: meal.meal_id,
      slot: meal.slot,
    });
  };

  const rerollSuggestedMeal = async () => {
    if (!selectedSuggestedMeal || rerollingSuggestedMeal) return;
    setRerollingSuggestedMeal(true);
    try {
      const result = await rerollClientNutritionMeal(accessToken, {
        day: selectedSuggestedMeal.day,
        meal_id: selectedSuggestedMeal.mealId,
        slot: selectedSuggestedMeal.slot,
      });
      if (result.meal_plan) {
        setData((current) =>
          current ? { ...current, meal_plan: result.meal_plan ?? current.meal_plan } : current,
        );
      } else {
        await load(viewDate);
      }
      lightTap();
    } catch (e) {
      Alert.alert(
        "Could not reroll meal",
        e instanceof Error ? e.message : "Try again in a moment.",
      );
    } finally {
      setRerollingSuggestedMeal(false);
    }
  };
  // Leave room for the bottom FAB so meal rows aren't covered.
  const scrollBottomPad = fabBottom + FAB_SIZE + 24;

  const recentFoods = Array.isArray(data?.recent_foods) ? data.recent_foods : [];
  const commonFoods = Array.isArray(data?.common_foods) ? data.common_foods : [];
  const quickFoods = [
    ...recentFoods,
    ...commonFoods.filter(
      (food) => !recentFoods.some((recent) => recent.id === food.id),
    ),
  ].slice(0, 10);

  if (presalePreview && presaleLaunchAt) {
    return (
      <ScrollView
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          isStandalone ? s.contentStandalone : null,
          { paddingBottom: scrollBottomPad },
        ]}
        showsVerticalScrollIndicator={false}
        style={s.scroll}
      >
        <PresaleLaunchCountdown
          launchAt={presaleLaunchAt}
          coachName={coachName}
          themeMode={themeMode}
        />
      </ScrollView>
    );
  }

  return (
    <View style={s.screen}>
      {onBack ? (
        <View style={[s.backBar, { paddingTop: standaloneTopInset }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={12}
            onPress={onBack}
            style={({ pressed }) => [s.backBtn, pressed ? { opacity: 0.7 } : null]}
          >
            <Ionicons name="chevron-back" size={22} color={c.textPrimary} />
            <Text style={s.backLabel}>Fuel</Text>
          </Pressable>
        </View>
      ) : null}

      {loading && !data ? (
        <View style={s.center}>
          <ActivityIndicator color={c.primary} />
          <Text style={s.loadingText}>Loading nutrition…</Text>
        </View>
      ) : (
      <ScrollView
        contentContainerStyle={[
          s.content,
          embedded ? s.contentEmbedded : null,
          isStandalone ? s.contentStandalone : null,
          { paddingBottom: scrollBottomPad },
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
        <View style={[s.pageHeader, isStandalone ? s.pageHeaderStandalone : null]}>
          <View style={s.pageHeaderText}>
            <Text style={s.pageTitle}>
              {isViewingToday ? "Fuel" : formatViewDateLabel(viewDate, today)}
            </Text>
            <Text style={s.pageDate}>{formatFullDate(viewDate)}</Text>
          </View>
          <View style={s.headerActions}>
            {!isViewingToday ? (
              <Pressable
                accessibilityLabel="Jump to today"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setViewDate(today)}
                style={({ pressed }) => [s.todayResetBtn, pressed ? { opacity: 0.7 } : null]}
              >
                <Text style={s.todayResetText}>Today</Text>
              </Pressable>
            ) : null}
            <View style={s.dayNav}>
              <Pressable
                accessibilityLabel="Previous day"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setViewDate((d) => shiftIsoDate(d, -1))}
                style={({ pressed }) => [s.dayNavBtn, pressed ? s.dayNavBtnPressed : null]}
              >
                <Ionicons color={c.textSecondary} name="chevron-back" size={18} />
              </Pressable>
              <View style={s.dayNavDivider} />
              <Pressable
                accessibilityLabel="Next day"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setViewDate((d) => shiftIsoDate(d, 1))}
                style={({ pressed }) => [s.dayNavBtn, pressed ? s.dayNavBtnPressed : null]}
              >
                <Ionicons color={c.textSecondary} name="chevron-forward" size={18} />
              </Pressable>
            </View>
            <Pressable
              accessibilityLabel="Nutrition targets"
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setGoalsOpen(true)}
              style={({ pressed }) => [s.optionsBtn, pressed ? s.dayNavBtnPressed : null]}
            >
              <Ionicons color={c.primary} name="options-outline" size={18} />
            </Pressable>
          </View>
        </View>

        {showNutritionTracking &&
        !isProExperience &&
        hasNutritionPlan &&
        data?.wants_meal_plan &&
        planDays.length === 0 ? (
          <View style={s.mealPlanPending}>
            <Ionicons name="restaurant-outline" size={16} color={c.primary} />
            <Text style={s.mealPlanPendingText}>
              Your coach is building your meal plan. You&apos;ll be notified when it&apos;s ready.
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={s.card}>
            <Text style={s.errorText}>
              {isProExperience && (/coaching account/i.test(error) || /not_linked/i.test(error))
                ? "We couldn't load Fuel yet. Pull to refresh and try again, or email support@fitfo.app."
                : error}
            </Text>
            <Pressable
              accessibilityLabel="Retry loading nutrition"
              accessibilityRole="button"
              onPress={() => {
                setLoading(true);
                void load(viewDate);
              }}
              style={s.primaryBtn}
            >
              <Text style={s.primaryBtnText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {showNutritionTracking && targetsAreEstimated && !isProExperience ? (
          <View style={s.estimatedTargetsBanner}>
            <Ionicons color={c.primary} name="information-circle-outline" size={16} />
            <Text style={s.estimatedTargetsText}>
              Estimated targets from your intake. Your coach may refine these.
            </Text>
          </View>
        ) : null}
        {showNutritionTracking && targetsAreEstimated && isProExperience ? (
          <View style={s.estimatedTargetsBanner}>
            <Ionicons color={c.primary} name="information-circle-outline" size={16} />
            <Text style={s.estimatedTargetsText}>
              Starting targets from your profile. Tap the options icon to edit calories.
            </Text>
          </View>
        ) : null}

        {showNutritionTracking ? (
          <NutritionSummaryCard
            caloriesLogged={num(totals.calories)}
            caloriesTarget={num(displayTargets.calories)}
            carbsLogged={num(totals.carbs_g)}
            carbsTarget={num(displayTargets.carbs_g)}
            fatLogged={num(totals.fat_g)}
            fatTarget={num(displayTargets.fat_g)}
            proteinLogged={num(totals.protein_g)}
            proteinTarget={num(displayTargets.protein_g)}
            styles={s}
            themeMode={themeMode}
          />
        ) : null}

        {showNutritionTracking && logs.length > 0 ? (
          <View style={s.logSection}>
            <Text style={s.sectionTitle}>{isViewingToday ? "Meals" : "Logged"}</Text>
            {logs.map((log) => (
              <LogRow
                key={log.id}
                log={log}
                onAddMore={openFabMenu}
                onDelete={() => void removeLog(log)}
                onPress={() => openEditLog(log)}
                styles={s}
                theme={theme}
              />
            ))}
          </View>
        ) : null}

        {showNutritionTracking && isViewingToday && logs.length === 0 ? (
          <View style={s.todayLogCard}>
            <View style={s.emptyHeader}>
              <Text style={s.emptyTitle}>Today&apos;s log</Text>
              <Pressable
                accessibilityLabel="Copy yesterday meals"
                accessibilityRole="button"
                disabled={copyBusy}
                onPress={() => void copyYesterdayMeals()}
                style={({ pressed }) => [
                  s.copyBtn,
                  pressed ? s.copyBtnPressed : null,
                  copyBusy ? s.btnDisabled : null,
                ]}
              >
                <Ionicons color={c.primary} name="copy-outline" size={15} />
                <Text style={s.copyBtnText}>{copyBusy ? "Copying…" : "Copy yesterday"}</Text>
              </Pressable>
            </View>
            <View style={s.emptyBody}>
              <View style={s.emptyIcon}>
                <Ionicons color={c.primary} name="restaurant-outline" size={18} />
              </View>
              <Text style={s.emptyText}>Nothing logged yet</Text>
              <Text style={s.emptyHint}>Log your first meal for today</Text>
              <Pressable
                accessibilityLabel="Add food"
                accessibilityRole="button"
                onPress={openAddFoodSheet}
                style={({ pressed }) => [
                  s.addFoodBtn,
                  pressed ? s.addFoodBtnPressed : null,
                ]}
              >
                <Ionicons color="#FFFFFF" name="add" size={18} />
                <Text style={s.addFoodBtnText}>Add food</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {showNutritionTracking && todayPlanMeals.length > 0 ? (
          <View style={s.card}>
            <View style={s.suggestedHeader}>
              <Text style={s.sectionTitle}>Suggested</Text>
            </View>
            <Text style={s.suggestedHint}>
              Tap a meal to see the recipe, or swap it for a different option.
            </Text>
            {todayPlanMeals.map((meal, index) => (
              <Pressable
                accessibilityLabel={`View ${meal.recipe?.name ?? meal.slot} recipe`}
                accessibilityRole="button"
                key={meal.meal_id}
                onPress={() => openSuggestedMeal(meal, index)}
                style={({ pressed }) => [s.mealCard, pressed ? s.mealCardPressed : null]}
              >
                <View style={s.mealHead}>
                  <Text style={s.mealSlot}>{SLOT_LABELS[meal.slot] ?? titleCase(meal.slot)}</Text>
                  {meal.nutrition?.calories ? (
                    <Text style={s.mealCals}>{Math.round(num(meal.nutrition.calories))} cal</Text>
                  ) : null}
                </View>
                <Text style={s.mealName}>{meal.recipe?.name ?? "—"}</Text>
                <View style={s.mealViewRow}>
                  <Ionicons color={c.primary} name="swap-horizontal" size={13} />
                  <Text style={s.mealLogHint}>View recipe & macros · swap meal</Text>
                  <Ionicons color={c.primary} name="chevron-forward" size={14} />
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
      </ScrollView>
      )}

      {undoLog ? (
        <View style={[s.undoBar, { bottom: fabBottom + FAB_SIZE + 12 }]}>
          <Text style={s.undoText}>Meal removed</Text>
          <Pressable accessibilityRole="button" onPress={() => void undoDelete()}>
            <Text style={s.undoAction}>Undo</Text>
          </Pressable>
        </View>
      ) : null}

      {fabMenuOpen ? (
        <NutritionFabMenu
          bottom={menuActionsBottom}
          onClose={() => setFabMenuOpen(false)}
          onSelect={handleFabAction}
          themeMode={themeMode}
          visible
        />
      ) : null}

      <AddFoodSheet
        onClose={() => setAddFoodSheetOpen(false)}
        onSelect={handleFabAction}
        themeMode={themeMode}
        visible={addFoodSheetOpen}
      />

      {showNutritionTracking ? (
        <Pressable
          accessibilityLabel={
            fabMenuOpen
              ? "Close food menu"
              : isViewingToday
                ? "Log food"
                : "Log food for this day"
          }
          accessibilityRole="button"
          onPress={openFabMenu}
          style={[s.fab, { bottom: fabBottom }]}
        >
          <Ionicons
            color={isDark ? "#080808" : c.surface}
            name={fabMenuOpen ? "close" : "add"}
            size={26}
          />
        </Pressable>
      ) : null}

      {goalsOpen ? (
        <NutritionGoalsSheet
          onClose={() => setGoalsOpen(false)}
          onSave={async (next: NutritionTargetsInput) => {
            await updateClientNutritionTargets(accessToken, next);
            await load(viewDate);
          }}
          recommendedTargets={data?.recommended_targets ?? null}
          targets={displayTargets}
          themeMode={themeMode}
          visible
        />
      ) : null}

      {selectedSuggestedMealValue ? (
        <NutritionMealDetailsSheet
          dayLabel={formatViewDateLabel(viewDate, today)}
          meal={selectedSuggestedMealValue}
          onClose={() => {
            if (!rerollingSuggestedMeal) setSelectedSuggestedMeal(null);
          }}
          onLog={() => {
            setSelectedSuggestedMeal(null);
            openConfirm(buildMealFromPlanSlot(selectedSuggestedMealValue));
          }}
          onReroll={() => void rerollSuggestedMeal()}
          rerolling={rerollingSuggestedMeal}
          themeMode={themeMode}
        />
      ) : null}

      {loggingOpen ? (
        <FoodLoggingModal
          accessToken={accessToken}
          clientId={clientId}
          commonFoods={commonFoods}
          editingLogId={editingLogId}
          initialMeal={initialModalMeal}
          initialMode={loggingInitialMode}
          logDate={viewDate}
          onClose={() => {
            setLoggingOpen(false);
            setInitialModalMeal(null);
            setEditingLogId(null);
            setLoggingInitialMode(null);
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
          visible
        />
      ) : null}

      {confirmMeal ? (
        <FitFoModal
          animationType="fade"
          onRequestClose={() => setConfirmMeal(null)}
          transparent
          visible
        >
          <Pressable onPress={() => setConfirmMeal(null)} style={s.confirmBackdrop}>
            <Pressable onPress={(e) => e.stopPropagation()} style={s.confirmSheet}>
              <Text style={s.confirmTitle}>{confirmMeal.name || "Log meal"}</Text>
              <Text style={s.confirmMeta}>
                {formatMacroSummary(confirmMeal.totalMacros)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={confirmBusy}
                onPress={() => void confirmAndLogMeal(confirmMeal)}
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
                onPress={() => openEditMeal(confirmMeal)}
                style={s.secondaryBtn}
              >
                <Text style={s.secondaryBtnText}>Edit first</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setConfirmMeal(null)}>
                <Text style={s.cancelText}>Cancel</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </FitFoModal>
      ) : null}
    </View>
  );
}

/** FitFo-branded macro accents (orange family + cool/warm contrast). */
const MACRO_RING_COLORS = {
  protein: "#FF6F22",
  carbs: "#5B9FFF",
  fat: "#F0B429",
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

function MacroChip({
  label,
  logged,
  target,
  color,
  styles,
}: {
  label: string;
  logged: number;
  target: number;
  color: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const progress = macroProgressRatio(logged, target);
  return (
    <View
      accessibilityLabel={`${label} ${Math.round(logged)} of ${Math.round(target)} grams`}
      style={styles.macroChip}
    >
      <Text style={styles.macroChipLabel}>{label}</Text>
      <View style={styles.macroChipTrack}>
        <View
          style={[
            styles.macroChipFill,
            { width: `${Math.round(progress * 100)}%`, backgroundColor: color },
          ]}
        />
      </View>
      <Text style={styles.macroChipValue}>
        {Math.round(logged)}
        <Text style={styles.macroChipUnit}>g</Text>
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
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const progress = macroProgressRatio(caloriesLogged, caloriesTarget);
  const remaining = Math.max(0, caloriesTarget - caloriesLogged);
  const size = 96;
  const stroke = 10;
  const track =
    theme.mode === "dark" ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.08)";

  return (
    <View style={styles.summaryStack}>
      <View
        accessibilityLabel={`${Math.round(caloriesLogged)} of ${Math.round(caloriesTarget)} calories. ${remaining} left.`}
        style={styles.summaryHero}
      >
        <View style={styles.summaryHeroCopy}>
          <Text style={styles.summaryHeroEyebrow}>Total calories</Text>
          <Text style={styles.summaryHeroValue}>
            {Math.round(caloriesLogged).toLocaleString()}
            <Text style={styles.summaryHeroUnit}> kcal</Text>
          </Text>
          <Text style={styles.summaryHeroMeta}>
            {remaining.toLocaleString()} left · {Math.round(caloriesTarget).toLocaleString()} goal
          </Text>
        </View>
        <View style={styles.summaryHeroRing}>
          <ProgressRing
            fillColor={theme.colors.primary}
            progress={progress}
            size={size}
            stroke={stroke}
            trackColor={track}
          />
          <View style={styles.summaryHeroFlame}>
            <Ionicons color={theme.colors.primary} name="flame" size={22} />
          </View>
        </View>
      </View>

      <View style={styles.macroChipRow}>
        <MacroChip
          color={MACRO_RING_COLORS.protein}
          label="Protein"
          logged={proteinLogged}
          styles={styles}
          target={proteinTarget}
        />
        <MacroChip
          color={MACRO_RING_COLORS.carbs}
          label="Carbs"
          logged={carbsLogged}
          styles={styles}
          target={carbsTarget}
        />
        <MacroChip
          color={MACRO_RING_COLORS.fat}
          label="Fat"
          logged={fatLogged}
          styles={styles}
          target={fatTarget}
        />
      </View>
    </View>
  );
}

function LogRow({
  log,
  onAddMore,
  onDelete,
  onPress,
  styles,
  theme,
}: {
  log: NutritionLogEntry;
  onAddMore: () => void;
  onDelete: () => void;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const name = log.meal_name || log.food_name || "Meal";
  const foodDetail =
    log.meal_name &&
    log.food_name &&
    log.food_name.trim().toLowerCase() !== log.meal_name.trim().toLowerCase()
      ? log.food_name.trim()
      : null;
  const time = formatLogTime(log.logged_at);
  const cals = Math.round(num(log.calories));
  return (
    <Pressable
      accessibilityLabel={`Edit ${name}`}
      accessibilityRole="button"
      onLongPress={onDelete}
      onPress={onPress}
      style={styles.logRow}
    >
      <View style={styles.logBody}>
        <Text numberOfLines={1} style={styles.logName}>
          {name}
        </Text>
        <View style={styles.logCalRow}>
          <Ionicons color={theme.colors.primary} name="flame" size={13} />
          <Text style={styles.logMacros}>{cals} kcal</Text>
          {time ? <Text style={styles.logTime}>· {time}</Text> : null}
        </View>
        {foodDetail ? (
          <Text numberOfLines={1} style={styles.logFoodDetail}>
            {foodDetail}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityLabel="Log more food"
        accessibilityRole="button"
        hitSlop={8}
        onPress={(e) => {
          e.stopPropagation?.();
          onAddMore();
        }}
        style={styles.logAddBtn}
      >
        <Ionicons color={theme.colors.textMuted} name="add" size={20} />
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
    backBar: {
      paddingHorizontal: 20,
      paddingBottom: 10,
    },
    backBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      alignSelf: "flex-start",
      minHeight: 44,
    },
    backLabel: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.textPrimary,
    },
    scroll: { flex: 1 },
    content: {
      paddingHorizontal: 10,
      paddingTop: COACHING_PAGE.padTop,
      gap: COACHING_PAGE.gap,
    },
    contentEmbedded: { paddingTop: 4 },
    contentStandalone: {
      paddingHorizontal: 12,
      paddingTop: 14,
      gap: 20,
    },
    pageHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 2,
      paddingTop: 0,
      marginBottom: 4,
    },
    pageHeaderStandalone: {
      marginBottom: 6,
      paddingHorizontal: 0,
    },
    pageHeaderText: { flex: 1, minWidth: 0 },
    pageTitle: {
      fontFamily: F.black,
      fontSize: 24,
      letterSpacing: -0.55,
      color: c.textPrimary,
      lineHeight: 28,
    },
    pageDate: { fontFamily: F.medium, fontSize: 13, color: c.textMuted, marginTop: 4 },
    headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
    todayResetBtn: {
      height: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    todayResetText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    dayNav: {
      flexDirection: "row",
      alignItems: "center",
      height: 36,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    dayNavBtn: {
      width: 38,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    dayNavBtnPressed: { opacity: 0.55 },
    dayNavDivider: {
      width: StyleSheet.hairlineWidth,
      height: 18,
      backgroundColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)",
    },
    optionsBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    fab: {
      position: "absolute",
      right: 20,
      width: 60,
      height: 60,
      borderRadius: 30,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      zIndex: 20,
      elevation: 20,
      ...theme.shadows.primary,
    },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10 },
    loadingText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    card: {
      borderRadius: COACHING_PAGE.cardRadius,
      padding: 16,
      gap: 14,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.22)" : "rgba(71,88,240,0.16)",
      backgroundColor: c.surface,
      ...theme.shadows.card,
    },
    summaryStack: { gap: 14 },
    summaryHero: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      borderRadius: 28,
      paddingHorizontal: 22,
      paddingVertical: 22,
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? "rgba(255,111,34,0.28)" : "rgba(71,88,240,0.18)",
    },
    summaryHeroCopy: { flex: 1, minWidth: 0, gap: 4 },
    summaryHeroEyebrow: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textSecondary,
    },
    summaryHeroValue: {
      fontFamily: F.display,
      fontSize: 34,
      lineHeight: 38,
      letterSpacing: -1,
      color: c.textPrimary,
    },
    summaryHeroUnit: {
      fontFamily: F.semiBold,
      fontSize: 18,
      color: c.textSecondary,
    },
    summaryHeroMeta: {
      fontFamily: F.medium,
      fontSize: 12.5,
      color: c.textMuted,
      marginTop: 2,
    },
    summaryHeroRing: {
      width: 96,
      height: 96,
      alignItems: "center",
      justifyContent: "center",
    },
    summaryHeroFlame: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
    },
    macroChipRow: { flexDirection: "row", gap: 10 },
    macroChip: {
      flex: 1,
      borderRadius: 18,
      paddingHorizontal: 12,
      paddingVertical: 12,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
    },
    macroChipLabel: {
      fontFamily: F.semiBold,
      fontSize: 12,
      color: c.textSecondary,
    },
    macroChipTrack: {
      height: 5,
      borderRadius: 999,
      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
      overflow: "hidden",
    },
    macroChipFill: { height: 5, borderRadius: 999 },
    macroChipValue: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.textPrimary,
    },
    macroChipUnit: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    todayLogCard: {
      borderRadius: 22,
      paddingHorizontal: 22,
      paddingTop: 20,
      paddingBottom: 26,
      minHeight: 200,
      gap: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    emptyHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    emptyTitle: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
    },
    emptyBody: {
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      paddingVertical: 6,
      paddingHorizontal: 8,
    },
    emptyIcon: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 2,
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
    },
    emptyText: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textPrimary,
      textAlign: "center",
    },
    emptyHint: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: c.textMuted,
      textAlign: "center",
    },
    addFoodBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 12,
      paddingHorizontal: 18,
      paddingVertical: 12,
      borderRadius: 999,
      backgroundColor: c.primary,
      minWidth: 148,
    },
    addFoodBtnPressed: { opacity: 0.85 },
    addFoodBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: "#FFFFFF",
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.28)",
      backgroundColor: isDark ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.08)",
    },
    copyBtnPressed: { opacity: 0.6 },
    copyBtnText: { fontFamily: F.semiBold, fontSize: 12, color: c.primary },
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
    dateChipText: { fontFamily: F.semiBold, fontSize: 13, color: c.textMuted },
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
    estimatedTargetsBanner: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.22)" : "rgba(71,88,240,0.16)",
      backgroundColor: isDark ? "rgba(255,111,34,0.08)" : "rgba(71,88,240,0.06)",
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    estimatedTargetsText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textSecondary,
    },
    mealPlanPending: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.25)",
      backgroundColor: isDark ? "rgba(255,111,34,0.10)" : "rgba(71,88,240,0.07)",
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    mealPlanPendingText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 17,
      color: c.textSecondary,
    },
    errorText: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: c.error },
    logSection: { gap: 12, paddingHorizontal: 0 },
    mealGroup: { gap: 0 },
    mealGroupTitle: { fontFamily: F.bold, fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase", color: c.textMuted, marginBottom: 2 },
    sectionTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary, letterSpacing: -0.35 },
    suggestedHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingVertical: 2,
    },
    suggestedHint: {
      fontFamily: F.medium,
      fontSize: 11,
      lineHeight: 15,
      color: c.textMuted,
      marginTop: 2,
      marginBottom: 8,
    },
    primaryBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      borderRadius: COACHING_PAGE.btnRadius,
      paddingHorizontal: 14,
      paddingVertical: 13,
      backgroundColor: c.primary,
    },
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
    logRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 16,
      paddingHorizontal: 16,
      borderRadius: 22,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    logBody: { flex: 1, minWidth: 0, gap: 4 },
    logName: {
      fontFamily: F.bold,
      fontSize: 16,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    logCalRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    logFoodDetail: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 16,
      color: c.textMuted,
    },
    logMacros: {
      fontFamily: F.semiBold,
      fontSize: 13,
      color: c.textSecondary,
    },
    logTime: {
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    logAddBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
    },
    mealCard: { borderRadius: 12, padding: 11, gap: 3, backgroundColor: c.surfaceMuted },
    mealCardPressed: { opacity: 0.78, transform: [{ scale: 0.995 }] },
    mealHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    mealSlot: { fontFamily: F.bold, fontSize: 10, letterSpacing: 0.8, textTransform: "uppercase", color: c.primary },
    mealCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    mealName: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    mealViewRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  });
};
