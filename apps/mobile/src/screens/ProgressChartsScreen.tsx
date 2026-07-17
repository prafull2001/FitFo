import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  } from "react";
import {
  ActivityIndicator,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { augmentWeightEntriesWithProfile } from "../lib/athleteBodyMetrics";
import { useCurrentUserStreak } from "../hooks/useCurrentUserStreak";
import { useScreenTopInset, FitFoModal } from "../lib/appInsets";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type {
  BodyWeightEntryRecord,
  CompletedWorkoutRecord,
  UserProfile,
} from "../types";
import {
  buildStrengthData,
  STRENGTH_FILTER_GROUPS,
  type StrPoint,
} from "../lib/strengthAnalytics";
import { buildExercisePrStats } from "../lib/strengthPrStats";
import { StrengthPrHero } from "../components/strength/StrengthPrHero";
import {
  lbsToKg,
  weightUnitForSystem,
  type MeasurementUnitSystem,
  type WeightUnit,
} from "../lib/measurementUnits";
import {
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
} from "../lib/fitfo";

function displayWeightFromLbs(lbs: number, unit: WeightUnit): number {
  if (unit === "kg") {
    return Number(lbsToKg(lbs).toFixed(1));
  }
  return Math.round(lbs * 10) / 10;
}

function weightUnitLabel(unit: WeightUnit, plural = false): string {
  if (unit === "kg") {
    return "kg";
  }
  return plural ? "lbs" : "lb";
}

type LiftKey = "bench" | "squat" | "deadlift" | "ohp";
type ChartsTimeRange = "today" | "7d" | "30d" | "90d" | "all";
type ChartsSection = "overview" | "lifts" | "volume" | "body" | "strength";

const TIME_RANGE_OPTIONS: { key: ChartsTimeRange; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "all", label: "All" },
];

const SECTION_OPTIONS: { key: ChartsSection; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "lifts", label: "Lifts" },
  { key: "volume", label: "Volume" },
  { key: "body", label: "Body" },
  { key: "strength", label: "Strength" },
];

interface ProgressChartsScreenProps {
  accessToken?: string | null;
  bodyWeightError: string | null;
  completedWorkouts: CompletedWorkoutRecord[];
  error: string | null;
  isLoading: boolean;
  isSubmittingWeightEntry: boolean;
  onAddWeightEntry: (weightLbs: number) => Promise<void> | void;
  onRetry: () => void;
  profile: UserProfile;
  themeMode?: ThemeMode;
  unitSystem?: MeasurementUnitSystem;
  weightEntries: BodyWeightEntryRecord[];
}

interface LiftPoint {
  label: string;
  recordedAt: string;
  value: number;
}

interface PlotPoint {
  x: number;
  y: number;
}

interface ChartSeries {
  labels: string[];
  values: number[];
  yTicks: number[];
}

interface PersonalRecord {
  date: string | null;
  exercise: string;
  weight: number | null;
}

interface ChartsPalette {
  addPointBackground: string;
  addPointBorder: string;
  addPointText: string;
  badgeBackground: string;
  badgeText: string;
  disabledButton: string;
  inlineErrorBackground: string;
  inlineErrorText: string;
  inputPlaceholder: string;
  liftFill: string;
  liftGrid: string;
  modalInputBackground: string;
  modalInputBorder: string;
  quoteAuthor: string;
  quoteCard: string;
  quoteDot: string;
  quoteDotActive: string;
  quoteOrb: string;
  tabInactive: string;
  volumeFill: string;
  volumeGrid: string;
  volumeLine: string;
  volumePill: string;
  volumePillText: string;
  weightFill: string;
  weightGainPill: string;
  weightGainText: string;
  weightGrid: string;
  weightLine: string;
  weightLossPill: string;
  weightLossText: string;
}

const QUOTE_TEXT =
  "Your body can stand almost anything. It's your mind you have to convince.";

const LIGHT_THEME = getTheme("light");
const DARK_THEME = getTheme("dark");

const LIGHT_PALETTE: ChartsPalette = {
  addPointBackground: "#ECEEFF",
  addPointBorder: "#D8DCFF",
  addPointText: "#4758F0",
  badgeBackground: "#ECEEFF",
  badgeText: "#4758F0",
  disabledButton: "#A6B0C8",
  inlineErrorBackground: "#FFEDEE",
  inlineErrorText: "#C51F2D",
  inputPlaceholder: "#9AA6C3",
  liftFill: "rgba(71, 88, 240, 0.14)",
  liftGrid: "rgba(15, 30, 110, 0.08)",
  modalInputBackground: "#F3F6FF",
  modalInputBorder: "#DCE7F1",
  quoteAuthor: "rgba(255, 255, 255, 0.72)",
  quoteCard: "#3D48E5",
  quoteDot: "rgba(255, 255, 255, 0.34)",
  quoteDotActive: "#FFFFFF",
  quoteOrb: "rgba(255, 255, 255, 0.08)",
  tabInactive: "#EEF1F8",
  volumeFill: "rgba(44, 182, 125, 0.12)",
  volumeGrid: "rgba(25, 130, 85, 0.12)",
  volumeLine: "#2CB67D",
  volumePill: "#E3F5EC",
  volumePillText: "#16835A",
  weightFill: "rgba(22, 40, 103, 0.10)",
  weightGainPill: "#FCE8E8",
  weightGainText: "#C93535",
  weightGrid: "rgba(15, 30, 110, 0.08)",
  weightLine: "#162867",
  weightLossPill: "#E3F5EC",
  weightLossText: "#22A06B",
};

const DARK_PALETTE: ChartsPalette = {
  addPointBackground: "rgba(255, 111, 34, 0.14)",
  addPointBorder: "rgba(255, 111, 34, 0.26)",
  addPointText: "#FFAE80",
  badgeBackground: "rgba(255, 111, 34, 0.14)",
  badgeText: "#FFAE80",
  disabledButton: "#5A4E4A",
  inlineErrorBackground: "#2E1714",
  inlineErrorText: "#EAB0A9",
  inputPlaceholder: "#8A7E7A",
  liftFill: "rgba(255, 111, 34, 0.18)",
  liftGrid: "rgba(255, 130, 90, 0.14)",
  modalInputBackground: "#161312",
  modalInputBorder: "#332926",
  quoteAuthor: "rgba(246, 230, 220, 0.72)",
  quoteCard: "#26180F",
  quoteDot: "rgba(255, 125, 82, 0.34)",
  quoteDotActive: "#F8EDE6",
  quoteOrb: "rgba(255, 170, 120, 0.16)",
  tabInactive: "#1A1614",
  volumeFill: "rgba(49, 196, 141, 0.16)",
  volumeGrid: "rgba(49, 196, 141, 0.14)",
  volumeLine: "#31C48D",
  volumePill: "rgba(49, 196, 141, 0.14)",
  volumePillText: "#A8E8CC",
  weightFill: "rgba(255, 125, 80, 0.14)",
  weightGainPill: "rgba(255, 105, 60, 0.14)",
  weightGainText: "#E8ACA5",
  weightGrid: "rgba(255, 130, 90, 0.12)",
  weightLine: "#FF9648",
  weightLossPill: "rgba(255, 125, 80, 0.14)",
  weightLossText: "#E8C9B0",
};

const LIFT_META: Array<{
  aliases: string[];
  cardTitle: string;
  chartLabel: string;
  exclude?: string[];
  key: LiftKey;
}> = [
  {
    aliases: ["bench press", "bench", "flat bench", "barbell bench press"],
    cardTitle: "Bench Press",
    chartLabel: "Bench",
    key: "bench",
  },
  {
    aliases: ["back squat", "front squat", "squat"],
    cardTitle: "Squat",
    chartLabel: "Squat",
    exclude: ["split squat", "jump squat", "goblet squat"],
    key: "squat",
  },
  {
    aliases: ["deadlift", "sumo deadlift", "conventional deadlift", "rdl", "romanian deadlift"],
    cardTitle: "Deadlift",
    chartLabel: "Deadlift",
    key: "deadlift",
  },
  {
    aliases: ["overhead press", "ohp", "military press", "strict press"],
    cardTitle: "Overhead Press",
    chartLabel: "OHP",
    key: "ohp",
  },
];

function createStyles(
  theme: ReturnType<typeof getTheme>,
  palette: ChartsPalette,
) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 24,
      gap: 24,
    },
    header: {
      paddingBottom: 0,
    },
    brandRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 14,
    },
    brandBadge: {
      width: 32,
      height: 32,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primaryBright,
    },
    brandBadgeText: {
      color: theme.colors.surface,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    brandText: {
      color: theme.colors.primaryBright,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    eyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1,
      marginBottom: 4,
    },
    pageTitle: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 38,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    pageTitleAccent: {
      color: theme.colors.primaryBright,
    },
    quoteCard: {
      paddingHorizontal: 20,
      paddingTop: 20,
      paddingBottom: 16,
      borderRadius: 22,
      backgroundColor: palette.quoteCard,
      overflow: "hidden",
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.18)" : "transparent",
      ...theme.shadows.primary,
    },
    quoteOrb: {
      position: "absolute",
      top: -24,
      right: -18,
      width: 112,
      height: 112,
      borderRadius: 999,
      backgroundColor: palette.quoteOrb,
    },
    quoteText: {
      color: "#FFFFFF",
      fontSize: 17,
      lineHeight: 26,
      fontStyle: "italic",
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      maxWidth: "92%",
    },
    quoteAuthor: {
      marginTop: 10,
      color: palette.quoteAuthor,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      letterSpacing: 0.3,
    },
    quoteDots: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 16,
    },
    quoteDot: {
      width: 6,
      height: 6,
      borderRadius: 999,
      backgroundColor: palette.quoteDot,
    },
    quoteDotActive: {
      width: 18,
      backgroundColor: palette.quoteDotActive,
    },
    section: {
      paddingHorizontal: 0,
      marginBottom: 0,
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 20,
      lineHeight: 24,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      marginBottom: 14,
    },
    feedbackCard: {
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 18,
      paddingVertical: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      alignItems: "flex-start",
      gap: 8,
      ...theme.shadows.softCard,
    },
    feedbackTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    feedbackBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 22,
    },
    retryButton: {
      marginTop: 6,
      borderRadius: 999,
      backgroundColor: palette.addPointBackground,
      borderWidth: 1,
      borderColor: palette.addPointBorder,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    retryButtonText: {
      color: palette.addPointText,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    prGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      rowGap: 10,
    },
    prCard: {
      width: "48.5%",
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 14,
      paddingVertical: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    prExercise: {
      color: theme.colors.primaryBright,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
      textTransform: "uppercase",
      marginBottom: 5,
    },
    prValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
    },
    prWeight: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 30,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    prUnit: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginLeft: 4,
      marginBottom: 4,
    },
    prDate: {
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      marginTop: 6,
      minHeight: 14,
    },
    prBadge: {
      alignSelf: "flex-start",
      marginTop: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.badgeBackground,
    },
    prBadgeText: {
      color: palette.badgeText,
      fontSize: 9,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.4,
    },
    chartCard: {
      borderRadius: 22,
      backgroundColor: theme.colors.surface,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    chartTabs: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 14,
    },
    chartTabButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: palette.tabInactive,
      borderWidth: theme.mode === "dark" ? 1 : 0,
      borderColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.12)" : "transparent",
    },
    chartTabButtonActive: {
      backgroundColor: theme.colors.primaryBright,
      borderColor: theme.colors.primaryBright,
    },
    chartTabText: {
      color: theme.colors.textSecondary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    chartTabTextActive: {
      color: theme.colors.surface,
    },
    chartFrame: {
      flexDirection: "row",
      alignItems: "flex-start",
    },
    yAxis: {
      width: 50,
      marginRight: 8,
      position: "relative",
    },
    yAxisLabel: {
      position: "absolute",
      left: 0,
      width: 46,
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    chartMain: {
      flex: 1,
    },
    plotArea: {
      position: "relative",
    },
    gridLine: {
      position: "absolute",
      left: 0,
      right: 0,
      height: 1,
    },
    fillBar: {
      position: "absolute",
      width: 6,
      borderTopLeftRadius: 4,
      borderTopRightRadius: 4,
    },
    lineSegment: {
      position: "absolute",
      height: 3,
      borderRadius: 999,
    },
    point: {
      position: "absolute",
      width: 10,
      height: 10,
      borderRadius: 999,
      borderWidth: 2,
    },
    xAxisArea: {
      position: "relative",
      height: 28,
      marginTop: 10,
    },
    xAxisLabel: {
      position: "absolute",
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      textAlign: "center",
    },
    weightHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      marginBottom: 14,
    },
    weightCopy: {
      gap: 4,
      flex: 1,
    },
    weightLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
    },
    weightValueRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 4,
    },
    weightValue: {
      color: theme.colors.textPrimary,
      fontSize: 34,
      lineHeight: 36,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    weightUnit: {
      color: theme.colors.textMuted,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
      marginBottom: 5,
    },
    weightHeaderActions: {
      alignItems: "flex-end",
      gap: 8,
    },
    weightPill: {
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 7,
      backgroundColor: palette.weightLossPill,
    },
    weightPillGain: {
      backgroundColor: palette.weightGainPill,
    },
    weightPillText: {
      color: palette.weightLossText,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    weightPillTextGain: {
      color: palette.weightGainText,
    },
    addPointButton: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: palette.addPointBackground,
      borderWidth: 1,
      borderColor: palette.addPointBorder,
    },
    addPointButtonText: {
      color: palette.addPointText,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 10,
    },
    statCard: {
      flex: 1,
      borderRadius: 18,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 12,
      paddingVertical: 18,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    statValue: {
      color: theme.colors.textPrimary,
      fontSize: 28,
      lineHeight: 30,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textAlign: "center",
    },
    statLabel: {
      marginTop: 6,
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.7,
      textAlign: "center",
    },
    filterBar: {
      gap: 10,
      marginBottom: 4,
    },
    filterLabel: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    filterPillRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 2,
    },
    filterPill: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    filterPillActive: {
      backgroundColor: theme.colors.primaryBright,
      borderColor: theme.colors.primaryBright,
    },
    filterPillText: {
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textSecondary,
    },
    filterPillTextActive: {
      color: "#FFFFFF",
    },
    todayWorkoutRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.borderSoft,
      gap: 12,
    },
    todayWorkoutTitle: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    todayWorkoutMeta: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Medium",
    },
    modalOverlay: {
      flex: 1,
      justifyContent: "center",
      padding: 20,
      backgroundColor: theme.colors.overlay,
    },
    modalCard: {
      borderRadius: 24,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 20,
      paddingTop: 20,
      paddingBottom: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      ...theme.shadows.card,
    },
    modalCloseButton: {
      alignSelf: "flex-end",
    },
    modalCloseText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    modalEyebrow: {
      color: theme.colors.primaryBright,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 0.8,
      marginBottom: 6,
    },
    modalTitle: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 30,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    modalBody: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 22,
      marginTop: 8,
    },
    modalInputShell: {
      marginTop: 18,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 16,
      backgroundColor: palette.modalInputBackground,
      borderWidth: 1,
      borderColor: palette.modalInputBorder,
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    modalInput: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      paddingVertical: 0,
    },
    modalInputUnit: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
    },
    inlineErrorCard: {
      marginTop: 12,
      borderRadius: 14,
      backgroundColor: palette.inlineErrorBackground,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    inlineErrorText: {
      color: palette.inlineErrorText,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    modalPrimaryButton: {
      marginTop: 16,
      height: 50,
      borderRadius: 16,
      backgroundColor: theme.colors.primaryBright,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      ...theme.shadows.primary,
    },
    modalPrimaryButtonDisabled: {
      backgroundColor: palette.disabledButton,
      shadowOpacity: 0,
      elevation: 0,
    },
    modalPrimaryButtonText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
  });
}

const LIGHT_STYLES = createStyles(LIGHT_THEME, LIGHT_PALETTE);
const DARK_STYLES = createStyles(DARK_THEME, DARK_PALETTE);

interface ChartsThemeContextValue {
  palette: ChartsPalette;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}

const ChartsThemeContext = createContext<ChartsThemeContextValue | null>(null);

function useChartsTheme() {
  const value = useContext(ChartsThemeContext);
  if (!value) {
    throw new Error("Charts theme context is missing.");
  }

  return value;
}

const sanitizeWeightInput = (value: string) => {
  const cleaned = value.replace(/[^0-9.]/g, "");
  const [whole = "", decimal = ""] = cleaned.split(".");
  if (!cleaned.includes(".")) {
    return whole.slice(0, 4);
  }
  return `${whole.slice(0, 4)}.${decimal.slice(0, 1)}`;
};

function formatWeight(value: number | null) {
  if (value == null || !Number.isFinite(value)) {
    return "--";
  }

  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}

function formatVolume(value: number | null) {
  if (value == null || !Number.isFinite(value)) {
    return "--";
  }

  return Math.round(value).toLocaleString();
}

function formatCompactVolume(value: number) {
  const rounded = Math.round(value);
  if (rounded >= 1_000_000) {
    const millions = rounded / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (rounded >= 1_000) {
    const thousands = rounded / 1_000;
    return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return `${rounded}`;
}

function parseWeight(value: string) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeExerciseName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function formatChartDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function formatShortDate(value: string | null) {
  if (!value) {
    return "No logged PR yet";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getValueRange(values: number[], yTicks: number[]) {
  return {
    max: Math.max(...values, ...yTicks),
    min: Math.min(...values, ...yTicks),
  };
}

function buildTicks(values: number[], minimumStep: number) {
  if (!values.length) {
    return [];
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const rawRange = Math.max(max - min, minimumStep * 2);
  const paddedMin = Math.max(0, min - rawRange * 0.12);
  const paddedMax = max + rawRange * 0.12;
  const rawStep = Math.max((paddedMax - paddedMin) / 5, minimumStep);
  const step = Math.max(
    minimumStep,
    Math.ceil(rawStep / minimumStep) * minimumStep,
  );
  const first = Math.floor(paddedMin / step) * step;
  const last = Math.ceil(paddedMax / step) * step;
  const ticks: number[] = [];

  for (let current = last; current >= first; current -= step) {
    ticks.push(Number(current.toFixed(1)));
  }

  return ticks;
}

function buildPlotPoints(width: number, height: number, values: number[], yTicks: number[]) {
  const safeWidth = Math.max(width, 1);
  const safeHeight = Math.max(height, 1);
  const { min, max } = getValueRange(values, yTicks);
  const range = Math.max(max - min, 1);

  return values.map((value, index) => {
    const x =
      values.length === 1
        ? safeWidth / 2
        : (safeWidth / Math.max(values.length - 1, 1)) * index;
    const y = safeHeight - ((value - min) / range) * safeHeight;
    return { x, y };
  });
}

function getTickPosition(height: number, tick: number, values: number[], yTicks: number[]) {
  const { min, max } = getValueRange(values, yTicks);
  const range = Math.max(max - min, 1);
  return height - ((tick - min) / range) * height;
}

function interpolateY(points: PlotPoint[], targetX: number) {
  if (!points.length) {
    return 0;
  }

  if (targetX <= points[0].x) {
    return points[0].y;
  }

  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];

    if (targetX >= current.x && targetX <= next.x) {
      const ratio = (targetX - current.x) / Math.max(next.x - current.x, 1);
      return current.y + (next.y - current.y) * ratio;
    }
  }

  return points[points.length - 1].y;
}

function matchesLift(name: string, liftKey: LiftKey) {
  const meta = LIFT_META.find((entry) => entry.key === liftKey);
  if (!meta) {
    return false;
  }

  const normalized = normalizeExerciseName(name);
  if (meta.exclude?.some((term) => normalized.includes(term))) {
    return false;
  }

  return meta.aliases.some((alias) => normalized.includes(alias));
}

function buildLiftPoints(workouts: CompletedWorkoutRecord[]) {
  const sorted = [...workouts].sort((left, right) => {
    return (
      new Date(left.completed_at).getTime() - new Date(right.completed_at).getTime()
    );
  });
  const byLift: Record<LiftKey, LiftPoint[]> = {
    bench: [],
    squat: [],
    deadlift: [],
    ohp: [],
  };

  for (const workout of sorted) {
    const maxByLift: Partial<Record<LiftKey, number>> = {};

    for (const exercise of workout.exercises) {
      for (const meta of LIFT_META) {
        if (!matchesLift(exercise.name, meta.key)) {
          continue;
        }

        for (const set of exercise.sets) {
          if (!set.completed) {
            continue;
          }

          const weight = parseWeight(set.loggedWeight);
          if (weight == null || weight <= 0) {
            continue;
          }

          const currentMax = maxByLift[meta.key];
          if (currentMax == null || weight > currentMax) {
            maxByLift[meta.key] = weight;
          }
        }
      }
    }

    for (const meta of LIFT_META) {
      const workoutMax = maxByLift[meta.key];
      if (workoutMax == null) {
        continue;
      }

      byLift[meta.key].push({
        label: formatChartDate(workout.completed_at),
        recordedAt: workout.completed_at,
        value: workoutMax,
      });
    }
  }

  return byLift;
}

function buildLiftChartSeries(points: LiftPoint[]) {
  const recentPoints = points.slice(-7);
  const values = recentPoints.map((point) => point.value);
  return {
    labels: recentPoints.map((point) => point.label),
    values,
    yTicks: buildTicks(values, 5),
  };
}

function buildPersonalRecords(liftPoints: Record<LiftKey, LiftPoint[]>) {
  const records: Record<LiftKey, PersonalRecord> = {
    bench: { exercise: "Bench Press", weight: null, date: null },
    squat: { exercise: "Squat", weight: null, date: null },
    deadlift: { exercise: "Deadlift", weight: null, date: null },
    ohp: { exercise: "Overhead Press", weight: null, date: null },
  };

  for (const meta of LIFT_META) {
    const points = liftPoints[meta.key];
    let bestPoint: LiftPoint | null = null;

    for (const point of points) {
      if (!bestPoint || point.value > bestPoint.value) {
        bestPoint = point;
      }
    }

    if (bestPoint) {
      records[meta.key] = {
        exercise: meta.cardTitle,
        weight: bestPoint.value,
        date: bestPoint.recordedAt,
      };
    }
  }

  return records;
}

function buildWeightHistory(
  weightEntries: BodyWeightEntryRecord[],
  profile: UserProfile,
) {
  return augmentWeightEntriesWithProfile(weightEntries, profile);
}

function buildWeightChartSeries(entries: BodyWeightEntryRecord[]) {
  const recentEntries = entries.slice(-8);
  const values = recentEntries.map((entry) => entry.weight_lbs);
  return {
    labels: recentEntries.map((entry) => formatChartDate(entry.recorded_at)),
    values,
    yTicks: buildTicks(values, 1),
  };
}

function buildWeightChange(entries: BodyWeightEntryRecord[]) {
  if (!entries.length) {
    return null;
  }

  const latest = entries[entries.length - 1];
  const latestDate = new Date(latest.recorded_at);
  const monthStart = new Date(
    latestDate.getFullYear(),
    latestDate.getMonth(),
    1,
  ).getTime();
  const firstThisMonth = entries.find((entry) => {
    const entryDate = new Date(entry.recorded_at);
    return (
      entryDate.getFullYear() === latestDate.getFullYear() &&
      entryDate.getMonth() === latestDate.getMonth()
    );
  });
  const beforeMonth = [...entries]
    .reverse()
    .find((entry) => new Date(entry.recorded_at).getTime() < monthStart);
  const baseline = beforeMonth || firstThisMonth || entries[0];
  const delta = Number((latest.weight_lbs - baseline.weight_lbs).toFixed(1));

  return {
    current: latest.weight_lbs,
    delta,
  };
}

function formatLocalDateKey(date: Date) {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function startOfLocalWeek(date: Date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const day = start.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diff);
  return start;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function formatWeekLabel(date: Date) {
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function startOfLocalDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function formatHourLabel(hour: number) {
  if (hour === 0) {
    return "12a";
  }
  if (hour < 12) {
    return `${hour}a`;
  }
  if (hour === 12) {
    return "12p";
  }
  return `${hour - 12}p`;
}

function isWorkoutOnLocalDay(workout: CompletedWorkoutRecord, day: Date) {
  const completedAt = new Date(workout.completed_at);
  if (Number.isNaN(completedAt.getTime())) {
    return false;
  }
  return formatLocalDateKey(completedAt) === formatLocalDateKey(day);
}

function filterWorkoutsByRange(
  workouts: CompletedWorkoutRecord[],
  range: ChartsTimeRange,
  now = new Date(),
): CompletedWorkoutRecord[] {
  if (range === "all") {
    return workouts;
  }

  const todayStart = startOfLocalDay(now);
  if (range === "today") {
    return workouts.filter((workout) => isWorkoutOnLocalDay(workout, todayStart));
  }

  const dayOffsets: Record<Exclude<ChartsTimeRange, "today" | "all">, number> = {
    "7d": 6,
    "30d": 29,
    "90d": 89,
  };
  const cutoff = addDays(todayStart, -dayOffsets[range]);
  return workouts.filter((workout) => {
    const completedAt = new Date(workout.completed_at);
    return !Number.isNaN(completedAt.getTime()) && completedAt >= cutoff;
  });
}

function filterWeightEntriesByRange(
  entries: BodyWeightEntryRecord[],
  range: ChartsTimeRange,
  now = new Date(),
): BodyWeightEntryRecord[] {
  if (range === "all") {
    return entries;
  }

  const todayStart = startOfLocalDay(now);
  if (range === "today") {
    return entries.filter((entry) => {
      const recordedAt = new Date(entry.recorded_at);
      return (
        !Number.isNaN(recordedAt.getTime()) &&
        formatLocalDateKey(recordedAt) === formatLocalDateKey(todayStart)
      );
    });
  }

  const dayOffsets: Record<Exclude<ChartsTimeRange, "today" | "all">, number> = {
    "7d": 6,
    "30d": 29,
    "90d": 89,
  };
  const cutoff = addDays(todayStart, -dayOffsets[range]);
  return entries.filter((entry) => {
    const recordedAt = new Date(entry.recorded_at);
    return !Number.isNaN(recordedAt.getTime()) && recordedAt >= cutoff;
  });
}

function buildTodaySummary(workouts: CompletedWorkoutRecord[], now = new Date()) {
  const todayWorkouts = workouts.filter((workout) =>
    isWorkoutOnLocalDay(workout, now),
  );
  const sets = todayWorkouts.reduce(
    (count, workout) => count + getCompletedWorkoutSetCount(workout.exercises),
    0,
  );
  const volume = todayWorkouts.reduce(
    (total, workout) => total + getCompletedWorkoutVolume(workout.exercises),
    0,
  );

  return {
    workouts: todayWorkouts,
    count: todayWorkouts.length,
    sets,
    volume: Math.round(volume),
  };
}

function buildTodayHourlySeries(
  workouts: CompletedWorkoutRecord[],
  now = new Date(),
): ChartSeries {
  const todayKey = formatLocalDateKey(now);
  const volumeByHour = Array.from({ length: 24 }, () => 0);

  for (const workout of workouts) {
    const completedAt = new Date(workout.completed_at);
    if (Number.isNaN(completedAt.getTime())) {
      continue;
    }
    if (formatLocalDateKey(completedAt) !== todayKey) {
      continue;
    }
    volumeByHour[completedAt.getHours()] += getCompletedWorkoutVolume(
      workout.exercises,
    );
  }

  const activeHours = volumeByHour
    .map((value, hour) => ({ hour, value }))
    .filter((entry) => entry.value > 0);
  if (activeHours.length === 0) {
    return { labels: [], values: [], yTicks: [] };
  }

  const startHour = Math.max(0, activeHours[0].hour - 1);
  const endHour = Math.min(23, activeHours[activeHours.length - 1].hour + 1);
  const hours = Array.from(
    { length: endHour - startHour + 1 },
    (_, index) => startHour + index,
  );
  const values = hours.map((hour) => Math.round(volumeByHour[hour]));

  return {
    labels: hours.map(formatHourLabel),
    values,
    yTicks: buildTicks(values, getVolumeMinimumStep(values)),
  };
}

function buildDailyVolumeSeries(
  workouts: CompletedWorkoutRecord[],
  dayCount: number,
  now = new Date(),
): ChartSeries {
  const todayStart = startOfLocalDay(now);
  const days = Array.from({ length: dayCount }, (_, index) => {
    return addDays(todayStart, index - dayCount + 1);
  });
  const volumeByDay = new Map<string, number>(
    days.map((day) => [formatLocalDateKey(day), 0]),
  );

  for (const workout of workouts) {
    const completedAt = new Date(workout.completed_at);
    if (Number.isNaN(completedAt.getTime())) {
      continue;
    }
    const key = formatLocalDateKey(completedAt);
    if (!volumeByDay.has(key)) {
      continue;
    }
    volumeByDay.set(
      key,
      (volumeByDay.get(key) ?? 0) + getCompletedWorkoutVolume(workout.exercises),
    );
  }

  const values = days.map((day) => {
    return Math.round(volumeByDay.get(formatLocalDateKey(day)) ?? 0);
  });
  if (!values.some((value) => value > 0)) {
    return { labels: [], values: [], yTicks: [] };
  }

  return {
    labels: days.map((day, index) =>
      dayCount <= 7 || index % Math.ceil(dayCount / 6) === 0
        ? formatWeekLabel(day)
        : "",
    ),
    values,
    yTicks: buildTicks(values, getVolumeMinimumStep(values)),
  };
}

function buildVolumeSeriesForRange(
  workouts: CompletedWorkoutRecord[],
  range: ChartsTimeRange,
  now = new Date(),
): ChartSeries {
  if (range === "today") {
    return buildTodayHourlySeries(workouts, now);
  }
  if (range === "7d") {
    return buildDailyVolumeSeries(workouts, 7, now);
  }
  if (range === "30d") {
    return buildDailyVolumeSeries(workouts, 30, now);
  }
  return buildWeeklyVolumeSeries(workouts, now, range === "90d" ? 13 : 8);
}

function volumeSeriesTitle(range: ChartsTimeRange): string {
  switch (range) {
    case "today":
      return "Today by hour";
    case "7d":
      return "Daily volume · 7 days";
    case "30d":
      return "Daily volume · 30 days";
    case "90d":
      return "Weekly volume · 90 days";
    default:
      return "Weekly volume";
  }
}

function getVolumeMinimumStep(values: number[]) {
  const max = Math.max(...values, 0);
  if (max >= 100_000) {
    return 25_000;
  }
  if (max >= 50_000) {
    return 10_000;
  }
  if (max >= 10_000) {
    return 5_000;
  }
  if (max >= 5_000) {
    return 1_000;
  }
  if (max >= 1_000) {
    return 500;
  }
  return 100;
}

function buildWeeklyVolumeSeries(
  workouts: CompletedWorkoutRecord[],
  now = new Date(),
  weekCount = 8,
): ChartSeries {
  const currentWeekStart = startOfLocalWeek(now);
  const weeks = Array.from({ length: weekCount }, (_, index) => {
    return addDays(currentWeekStart, (index - weekCount + 1) * 7);
  });
  const volumeByWeek = new Map<string, number>(
    weeks.map((weekStart): [string, number] => [
      formatLocalDateKey(weekStart),
      0,
    ]),
  );

  for (const workout of workouts) {
    const completedAt = new Date(workout.completed_at);
    if (Number.isNaN(completedAt.getTime())) {
      continue;
    }

    const key = formatLocalDateKey(startOfLocalWeek(completedAt));
    if (!volumeByWeek.has(key)) {
      continue;
    }

    volumeByWeek.set(
      key,
      (volumeByWeek.get(key) ?? 0) + getCompletedWorkoutVolume(workout.exercises),
    );
  }

  const values = weeks.map((weekStart) => {
    const value = volumeByWeek.get(formatLocalDateKey(weekStart)) ?? 0;
    return Math.round(value);
  });

  if (!values.some((value) => value > 0)) {
    return { labels: [], values: [], yTicks: [] };
  }

  return {
    labels: weeks.map(formatWeekLabel),
    values,
    yTicks: buildTicks(values, getVolumeMinimumStep(values)),
  };
}


function SectionHeader({ title, hint }: { title: string; hint?: string }) {
  const { styles } = useChartsTheme();
  return (
    <View style={{ marginBottom: hint ? 4 : 14 }}>
      <Text style={[styles.sectionTitle, hint ? { marginBottom: 4 } : null]}>
        {title}
      </Text>
      {hint ? (
        <Text
          style={{
            color: styles.statLabel.color,
            fontSize: 12,
            fontFamily: "Satoshi-Medium",
            marginBottom: 10,
          }}
        >
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

function ChartsFilterBar({
  activeRange,
  onChangeRange,
}: {
  activeRange: ChartsTimeRange;
  onChangeRange: (range: ChartsTimeRange) => void;
}) {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.filterBar}>
      <Text style={styles.filterLabel}>Time range</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterPillRow}
      >
        {TIME_RANGE_OPTIONS.map((option) => {
          const isActive = option.key === activeRange;
          return (
            <Pressable
              key={option.key}
              onPress={() => onChangeRange(option.key)}
              style={[styles.filterPill, isActive ? styles.filterPillActive : null]}
            >
              <Text
                style={[
                  styles.filterPillText,
                  isActive ? styles.filterPillTextActive : null,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function ChartsSectionNav({
  activeSection,
  onChangeSection,
}: {
  activeSection: ChartsSection;
  onChangeSection: (section: ChartsSection) => void;
}) {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.filterBar}>
      <Text style={styles.filterLabel}>View</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterPillRow}
      >
        {SECTION_OPTIONS.map((option) => {
          const isActive = option.key === activeSection;
          return (
            <Pressable
              key={option.key}
              onPress={() => onChangeSection(option.key)}
              style={[styles.filterPill, isActive ? styles.filterPillActive : null]}
            >
              <Text
                style={[
                  styles.filterPillText,
                  isActive ? styles.filterPillTextActive : null,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function TodayActivityCard({
  summary,
  hourlySeries,
}: {
  summary: ReturnType<typeof buildTodaySummary>;
  hourlySeries: ChartSeries;
}) {
  const { palette, styles, theme } = useChartsTheme();
  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });

  return (
    <ChartCard>
      <View style={styles.weightHeader}>
        <View style={styles.weightCopy}>
          <Text style={styles.weightLabel}>WORKOUTS TODAY</Text>
          <View style={styles.weightValueRow}>
            <Text style={styles.weightValue}>{summary.count}</Text>
            <Text style={styles.weightUnit}>
              {summary.count === 1 ? "session" : "sessions"}
            </Text>
          </View>
        </View>
        <View style={styles.weightHeaderActions}>
          <View style={[styles.weightPill, { backgroundColor: palette.volumePill }]}>
            <Text style={[styles.weightPillText, { color: palette.volumePillText }]}>
              {formatVolume(summary.volume)} lb · {summary.sets} sets
            </Text>
          </View>
        </View>
      </View>

      <AreaLineChart
        emptyBody="Finish a workout today and your hourly volume chart will show up here."
        emptyTitle="No workouts logged today"
        fillColor={palette.volumeFill}
        formatYAxisLabel={(value) => `${formatCompactVolume(value)} lb`}
        gridColor={palette.volumeGrid}
        height={150}
        labels={hourlySeries.labels}
        lineColor={palette.volumeLine}
        pointFill={palette.volumeLine}
        pointStroke={theme.colors.surface}
        values={hourlySeries.values}
        yTicks={hourlySeries.yTicks}
      />

      {summary.workouts.length > 0 ? (
        <View style={{ marginTop: 14 }}>
          {summary.workouts.map((workout, index) => {
            const completedAt = new Date(workout.completed_at);
            const timeLabel = Number.isNaN(completedAt.getTime())
              ? ""
              : completedAt.toLocaleTimeString(undefined, {
                  hour: "numeric",
                  minute: "2-digit",
                });
            const sets = getCompletedWorkoutSetCount(workout.exercises);
            return (
              <View
                key={workout.id}
                style={[
                  styles.todayWorkoutRow,
                  index === summary.workouts.length - 1
                    ? { borderBottomWidth: 0 }
                    : null,
                ]}
              >
                <Text numberOfLines={1} style={styles.todayWorkoutTitle}>
                  {workout.title?.trim() || "Workout"}
                </Text>
                <Text style={styles.todayWorkoutMeta}>
                  {timeLabel ? `${timeLabel} · ` : ""}
                  {sets} sets
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <Text style={[styles.todayWorkoutMeta, { marginTop: 10 }]}>{todayLabel}</Text>
    </ChartCard>
  );
}

function PeriodVolumeCard({
  range,
  series,
  currentVolume,
  previousVolume,
}: {
  range: ChartsTimeRange;
  series: ChartSeries;
  currentVolume: number;
  previousVolume: number;
}) {
  const { palette, styles, theme } = useChartsTheme();
  const delta = currentVolume - previousVolume;
  let deltaText = "No volume in this range";
  if (previousVolume > 0) {
    deltaText = `${delta >= 0 ? "+" : "-"}${formatCompactVolume(Math.abs(delta))} lb vs prior period`;
  } else if (currentVolume > 0) {
    deltaText = "First logged period";
  }

  const headline =
    range === "today"
      ? "TODAY'S VOLUME"
      : range === "7d"
        ? "LAST 7 DAYS"
        : range === "30d"
          ? "LAST 30 DAYS"
          : "IN THIS RANGE";

  return (
    <ChartCard>
      <View style={styles.weightHeader}>
        <View style={styles.weightCopy}>
          <Text style={styles.weightLabel}>{headline}</Text>
          <View style={styles.weightValueRow}>
            <Text
              adjustsFontSizeToFit
              minimumFontScale={0.62}
              numberOfLines={1}
              style={styles.weightValue}
            >
              {formatVolume(currentVolume)}
            </Text>
            <Text style={styles.weightUnit}>lb</Text>
          </View>
        </View>
        <View style={styles.weightHeaderActions}>
          <View style={[styles.weightPill, { backgroundColor: palette.volumePill }]}>
            <Text style={[styles.weightPillText, { color: palette.volumePillText }]}>
              {deltaText}
            </Text>
          </View>
        </View>
      </View>

      <AreaLineChart
        emptyBody="Log completed sets with weight and reps to build your volume trend."
        emptyTitle="No volume in this range"
        fillColor={palette.volumeFill}
        formatYAxisLabel={(value) => `${formatCompactVolume(value)} lb`}
        gridColor={palette.volumeGrid}
        height={160}
        labels={series.labels}
        lineColor={palette.volumeLine}
        pointFill={palette.volumeLine}
        pointStroke={theme.colors.surface}
        values={series.values}
        yTicks={series.yTicks}
      />
    </ChartCard>
  );
}

function ChartCard({
  children,
}: {
  children: ReactNode;
}) {
  const { styles } = useChartsTheme();
  return <View style={styles.chartCard}>{children}</View>;
}

function QuoteCard() {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.quoteCard}>
      <View style={styles.quoteOrb} />
      <Text style={styles.quoteText}>"{QUOTE_TEXT}"</Text>
      <Text style={styles.quoteAuthor}>- Unknown</Text>
      <View style={styles.quoteDots}>
        <View style={[styles.quoteDot, styles.quoteDotActive]} />
        <View style={styles.quoteDot} />
        <View style={styles.quoteDot} />
      </View>
    </View>
  );
}

function FeedbackCard({
  actionLabel,
  body,
  isLoading = false,
  onAction,
  title,
}: {
  actionLabel?: string;
  body: string;
  isLoading?: boolean;
  onAction?: () => void;
  title: string;
}) {
  const { styles, theme } = useChartsTheme();
  return (
    <View style={styles.feedbackCard}>
      {isLoading ? (
        <ActivityIndicator color={theme.colors.primaryBright} size="small" />
      ) : null}
      <Text style={styles.feedbackTitle}>{title}</Text>
      <Text style={styles.feedbackBody}>{body}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} style={styles.retryButton}>
          <Text style={styles.retryButtonText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function PRCard({ exercise, weight, date }: PersonalRecord) {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.prCard}>
      <Text style={styles.prExercise}>{exercise}</Text>
      <View style={styles.prValueRow}>
        <Text style={styles.prWeight}>{formatWeight(weight)}</Text>
        <Text style={styles.prUnit}>lbs</Text>
      </View>
      <Text style={styles.prDate}>{formatShortDate(date)}</Text>
      <View style={styles.prBadge}>
        <Text style={styles.prBadgeText}>ALL-TIME PR</Text>
      </View>
    </View>
  );
}

function ChartTabs({
  activeTab,
  onChange,
}: {
  activeTab: LiftKey;
  onChange: (key: LiftKey) => void;
}) {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.chartTabs}>
      {LIFT_META.map((lift) => {
        const isActive = lift.key === activeTab;

        return (
          <Pressable
            key={lift.key}
            onPress={() => onChange(lift.key)}
            style={[
              styles.chartTabButton,
              isActive ? styles.chartTabButtonActive : null,
            ]}
          >
            <Text
              style={[
                styles.chartTabText,
                isActive ? styles.chartTabTextActive : null,
              ]}
            >
              {lift.chartLabel}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AreaLineChart({
  emptyBody,
  emptyTitle,
  fillColor,
  formatYAxisLabel = (value) => `${formatWeight(value)} lbs`,
  gridColor,
  height = 180,
  labels,
  lineColor,
  pointFill,
  pointStroke,
  values,
  yTicks,
}: {
  emptyBody: string;
  emptyTitle: string;
  fillColor: string;
  formatYAxisLabel?: (value: number) => string;
  gridColor: string;
  height?: number;
  labels: string[];
  lineColor: string;
  pointFill: string;
  pointStroke: string;
  values: number[];
  yTicks: number[];
}) {
  const { styles } = useChartsTheme();
  const [plotWidth, setPlotWidth] = useState(0);

  if (!values.length || !labels.length || !yTicks.length) {
    return <FeedbackCard body={emptyBody} title={emptyTitle} />;
  }

  const resolvedPlotWidth = plotWidth || 280;
  const points = buildPlotPoints(resolvedPlotWidth, height, values, yTicks);
  const sampleCount = Math.max(values.length * 12, 48);
  const fillSamples = Array.from({ length: sampleCount }, (_, index) => {
    const x = (resolvedPlotWidth / Math.max(sampleCount - 1, 1)) * index;
    return { x, y: interpolateY(points, x) };
  });

  return (
    <View style={styles.chartFrame}>
      <View style={[styles.yAxis, { height }]}>
        {yTicks.map((tick) => {
          const top = getTickPosition(height, tick, values, yTicks) - 8;
          return (
            <Text key={`tick-${tick}`} style={[styles.yAxisLabel, { top }]}>
              {formatYAxisLabel(tick)}
            </Text>
          );
        })}
      </View>

      <View style={styles.chartMain}>
        <View
          onLayout={(event) => {
            const nextWidth = Math.max(
              0,
              Math.round(event.nativeEvent.layout.width),
            );
            if (nextWidth !== plotWidth) {
              setPlotWidth(nextWidth);
            }
          }}
          style={[styles.plotArea, { height }]}
        >
          {yTicks.map((tick) => {
            const top = getTickPosition(height, tick, values, yTicks);
            return (
              <View
                key={`grid-${tick}`}
                style={[
                  styles.gridLine,
                  {
                    top,
                    backgroundColor: gridColor,
                  },
                ]}
              />
            );
          })}

          {fillSamples.map((sample, index) => (
            <View
              key={`fill-${index}`}
              style={[
                styles.fillBar,
                {
                  left: sample.x - 3,
                  top: sample.y,
                  bottom: 0,
                  backgroundColor: fillColor,
                },
              ]}
            />
          ))}

          {points.slice(0, -1).map((point, index) => {
            const nextPoint = points[index + 1];
            const dx = nextPoint.x - point.x;
            const dy = nextPoint.y - point.y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            const angle = Math.atan2(dy, dx);

            return (
              <View
                key={`segment-${index}`}
                style={[
                  styles.lineSegment,
                  {
                    width: distance,
                    left: (point.x + nextPoint.x) / 2 - distance / 2,
                    top: (point.y + nextPoint.y) / 2 - 1.5,
                    backgroundColor: lineColor,
                    transform: [{ rotateZ: `${angle}rad` }],
                  },
                ]}
              />
            );
          })}

          {points.map((point, index) => (
            <View
              key={`point-${labels[index]}`}
              style={[
                styles.point,
                {
                  left: point.x - 5,
                  top: point.y - 5,
                  backgroundColor: pointFill,
                  borderColor: pointStroke,
                },
              ]}
            />
          ))}
        </View>

        <View style={styles.xAxisArea}>
          {points.map((point, index) => {
            const width = 44;
            const left = Math.max(
              0,
              Math.min(point.x - width / 2, resolvedPlotWidth - width),
            );

            return (
              <Text
                key={`label-${labels[index]}`}
                style={[styles.xAxisLabel, { left, width }]}
              >
                {labels[index]}
              </Text>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function AddWeightPointModal({
  error,
  isSubmitting,
  onClose,
  onSubmit,
  visible,
}: {
  error: string | null;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (weightLbs: number) => Promise<void> | void;
  visible: boolean;
}) {
  const { palette, styles } = useChartsTheme();
  const [weightInput, setWeightInput] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const parsedWeight = parseWeight(weightInput);
  const canSubmit = parsedWeight != null && parsedWeight > 0 && !isSubmitting;

  useEffect(() => {
    if (!visible) {
      setWeightInput("");
      setSubmitError(null);
    }
  }, [visible]);

  return (
    <FitFoModal animationType="fade" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          <Pressable onPress={onClose} style={styles.modalCloseButton}>
            <Text style={styles.modalCloseText}>Close</Text>
          </Pressable>

          <Text style={styles.modalEyebrow}>Body Weight</Text>
          <Text style={styles.modalTitle}>Add a new point</Text>
          <Text style={styles.modalBody}>
            Save your latest body weight and the chart will update from your account data.
          </Text>

          <View style={styles.modalInputShell}>
            <TextInput
              keyboardType="decimal-pad"
              onChangeText={(value) => setWeightInput(sanitizeWeightInput(value))}
              placeholder="178"
              placeholderTextColor={palette.inputPlaceholder}
              style={styles.modalInput}
              value={weightInput}
            />
            <Text style={styles.modalInputUnit}>lbs</Text>
          </View>

          {submitError || error ? (
            <View style={styles.inlineErrorCard}>
              <Text style={styles.inlineErrorText}>{submitError || error}</Text>
            </View>
          ) : null}

          <Pressable
            disabled={!canSubmit}
            onPress={() => {
              if (parsedWeight == null || parsedWeight <= 0) {
                return;
              }

              Promise.resolve(onSubmit(parsedWeight))
                .then(() => {
                  onClose();
                })
                .catch((submissionError: unknown) => {
                  setSubmitError(
                    submissionError instanceof Error
                      ? submissionError.message
                      : "Unable to save your weight right now.",
                  );
                });
            }}
            style={[
              styles.modalPrimaryButton,
              !canSubmit ? styles.modalPrimaryButtonDisabled : null,
            ]}
          >
            {isSubmitting ? (
              <>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.modalPrimaryButtonText}>Saving</Text>
              </>
            ) : (
              <Text style={styles.modalPrimaryButtonText}>Save Weight Point</Text>
            )}
          </Pressable>
        </View>
      </View>
    </FitFoModal>
  );
}

function LiftProgressCard({
  activeLift,
  onChangeLift,
  series,
}: {
  activeLift: LiftKey;
  onChangeLift: (key: LiftKey) => void;
  series: ChartSeries;
}) {
  const { palette, theme } = useChartsTheme();
  return (
    <ChartCard>
      <ChartTabs activeTab={activeLift} onChange={onChangeLift} />
      <AreaLineChart
        emptyBody="Log completed sets with weight to start building your lift history."
        emptyTitle="No lift data yet"
        fillColor={palette.liftFill}
        gridColor={palette.liftGrid}
        labels={series.labels}
        lineColor={theme.colors.primaryBright}
        pointFill={theme.colors.primaryBright}
        pointStroke={theme.colors.surface}
        values={series.values}
        yTicks={series.yTicks}
      />
    </ChartCard>
  );
}

function WeeklyVolumeCard({
  currentWeekVolume,
  previousWeekVolume,
  series,
}: {
  currentWeekVolume: number;
  previousWeekVolume: number;
  series: ChartSeries;
}) {
  const { palette, styles, theme } = useChartsTheme();
  const delta = currentWeekVolume - previousWeekVolume;
  let deltaText = "No volume this week";
  if (previousWeekVolume > 0) {
    deltaText = `${delta >= 0 ? "+" : "-"}${formatCompactVolume(Math.abs(delta))} lb vs last week`;
  } else if (currentWeekVolume > 0) {
    deltaText = "First logged week";
  }

  return (
    <ChartCard>
      <View style={styles.weightHeader}>
        <View style={styles.weightCopy}>
          <Text style={styles.weightLabel}>THIS WEEK</Text>
          <View style={styles.weightValueRow}>
            <Text
              adjustsFontSizeToFit
              minimumFontScale={0.62}
              numberOfLines={1}
              style={styles.weightValue}
            >
              {formatVolume(currentWeekVolume)}
            </Text>
            <Text style={styles.weightUnit}>lb</Text>
          </View>
        </View>

        <View style={styles.weightHeaderActions}>
          <View
            style={[
              styles.weightPill,
              { backgroundColor: palette.volumePill },
            ]}
          >
            <Text
              style={[
                styles.weightPillText,
                { color: palette.volumePillText },
              ]}
            >
              {deltaText}
            </Text>
          </View>
        </View>
      </View>

      <AreaLineChart
        emptyBody="Log completed sets with weight and reps to build your weekly volume."
        emptyTitle="No weekly volume yet"
        fillColor={palette.volumeFill}
        formatYAxisLabel={(value) => `${formatCompactVolume(value)} lb`}
        gridColor={palette.volumeGrid}
        height={160}
        labels={series.labels}
        lineColor={palette.volumeLine}
        pointFill={palette.volumeLine}
        pointStroke={theme.colors.surface}
        values={series.values}
        yTicks={series.yTicks}
      />
    </ChartCard>
  );
}

function WeightTrackingCard({
  currentWeight,
  delta,
  isSubmitting,
  onAddPointPress,
  series,
}: {
  currentWeight: number | null;
  delta: number | null;
  isSubmitting: boolean;
  onAddPointPress: () => void;
  series: ChartSeries;
}) {
  const { palette, styles, theme } = useChartsTheme();
  const isLoss = (delta || 0) <= 0;
  const changeText =
    delta == null
      ? "No monthly change yet"
      : `${isLoss ? "▼" : "▲"} ${formatWeight(Math.abs(delta))} lbs this month`;

  return (
    <ChartCard>
      <View style={styles.weightHeader}>
        <View style={styles.weightCopy}>
          <Text style={styles.weightLabel}>CURRENT</Text>
          <View style={styles.weightValueRow}>
            <Text style={styles.weightValue}>{formatWeight(currentWeight)}</Text>
            <Text style={styles.weightUnit}>lbs</Text>
          </View>
        </View>

        <View style={styles.weightHeaderActions}>
          <View
            style={[
              styles.weightPill,
              !isLoss ? styles.weightPillGain : null,
            ]}
          >
            <Text
              style={[
                styles.weightPillText,
                !isLoss ? styles.weightPillTextGain : null,
              ]}
            >
              {changeText}
            </Text>
          </View>

          <Pressable onPress={onAddPointPress} style={styles.addPointButton}>
            <Text style={styles.addPointButtonText}>
              {isSubmitting ? "Saving..." : "Add Point"}
            </Text>
          </Pressable>
        </View>
      </View>

      <AreaLineChart
        emptyBody="Your signup weight will show up first, and each new entry will extend the chart."
        emptyTitle="No body weight history yet"
        fillColor={palette.weightFill}
        gridColor={palette.weightGrid}
        height={160}
        labels={series.labels}
        lineColor={palette.weightLine}
        pointFill={palette.weightLine}
        pointStroke={theme.colors.surface}
        values={series.values}
        yTicks={series.yTicks}
      />
    </ChartCard>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  const { styles } = useChartsTheme();
  return (
    <View style={styles.statCard}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function buildStrYTicks(values: number[]): number[] {
  if (!values.length) return [];
  const mn = Math.min(...values), mx = Math.max(...values);
  const raw = (mx - mn) || mn * 0.2 || 10;
  const step = Math.ceil(raw / 3 / 5) * 5;
  const base = Math.floor(mn / step) * step;
  return [base, base + step, base + step * 2, base + step * 3];
}

function StrengthLineChart({
  points,
  themeMode = "light",
  unitSystem = "imperial",
}: {
  points: StrPoint[];
  themeMode?: ThemeMode;
  unitSystem?: MeasurementUnitSystem;
}) {
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const [plotWidth, setPlotWidth] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const plotWidthRef = useRef(0);
  const lineColor = theme.colors.primary;
  const CHART_H = 180;
  const weightUnit = weightUnitForSystem(unitSystem);
  const unitLabel = weightUnitLabel(weightUnit, true);
  const displayPoints = useMemo(
    () =>
      points.map((point) => ({
        ...point,
        weight: displayWeightFromLbs(point.weight, weightUnit),
        e1rm: displayWeightFromLbs(point.e1rm, weightUnit),
      })),
    [points, weightUnit],
  );

  const values = displayPoints.map((p) => p.e1rm);
  const yTicks = buildStrYTicks(values);
  const yMin = yTicks[0] ?? 0;
  const yMax = yTicks[yTicks.length - 1] ?? 1;
  const yRange = yMax - yMin || 1;

  const pointCount = displayPoints.length;
  const getPlotPts = useCallback((w: number) =>
    displayPoints.map((_, i) => ({
      x: (i / Math.max(pointCount - 1, 1)) * w,
      y: ((yMax - displayPoints[i].e1rm) / yRange) * CHART_H,
    })),
    [displayPoints, pointCount, yMax, yRange],
  );

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const w = plotWidthRef.current;
        const pts = Array.from({ length: pointCount }, (_, i) => (i / Math.max(pointCount - 1, 1)) * w);
        const tx = e.nativeEvent.locationX;
        let best = 0, bestD = Infinity;
        pts.forEach((x, i) => { const d = Math.abs(x - tx); if (d < bestD) { bestD = d; best = i; } });
        setActiveIdx(best);
      },
      onPanResponderMove: (e) => {
        const w = plotWidthRef.current;
        const pts = Array.from({ length: pointCount }, (_, i) => (i / Math.max(pointCount - 1, 1)) * w);
        const tx = e.nativeEvent.locationX;
        let best = 0, bestD = Infinity;
        pts.forEach((x, i) => { const d = Math.abs(x - tx); if (d < bestD) { bestD = d; best = i; } });
        setActiveIdx(best);
      },
      onPanResponderRelease: () => setActiveIdx(null),
      onPanResponderTerminate: () => setActiveIdx(null),
    }),
  ).current;

  const w = plotWidth || 280;
  const plotPts = getPlotPts(w);
  const activePt = activeIdx !== null ? displayPoints[activeIdx] : null;
  const activePlotPt = activeIdx !== null ? plotPts[activeIdx] : null;
  const s = strStyles(theme, palette);

  // X-axis: show ~5 evenly spaced labels
  const xLabelStep = Math.max(1, Math.floor(pointCount / 5));
  const xLabelIndices = new Set(
    Array.from({ length: pointCount }, (_, i) => i).filter(
      (i) => i % xLabelStep === 0 || i === pointCount - 1,
    ),
  );

  return (
    <View style={s.chartCard}>
      {/* Tooltip */}
      {activePt && activePlotPt ? (
        <View
          style={[
            s.tooltip,
            { left: Math.max(8, Math.min(activePlotPt.x + 58 - 88, w + 58 - 176)) },
          ]}
        >
          <Text style={s.tooltipDate}>{activePt.label}</Text>
          <Text style={s.tooltipSet}>
            {activePt.weight} {unitLabel} × {activePt.reps} reps
          </Text>
          <Text style={s.tooltipE1RM}>
            Est. 1RM: {activePt.e1rm} {unitLabel}
          </Text>
        </View>
      ) : null}

      <View style={{ flexDirection: "row" }}>
        {/* Y-axis */}
        <View style={[s.yAxis, { height: CHART_H }]}>
          {yTicks.map((tick) => (
            <Text
              key={`yt-${tick}`}
              style={[s.yLabel, { top: ((yMax - tick) / yRange) * CHART_H - 8 }]}
            >
              {tick}
            </Text>
          ))}
        </View>

        {/* Plot area */}
        <View
          style={[s.plotArea, { height: CHART_H }]}
          onLayout={(e) => {
            const nextW = Math.round(e.nativeEvent.layout.width);
            if (nextW !== plotWidth) { setPlotWidth(nextW); plotWidthRef.current = nextW; }
          }}
          {...panResponder.panHandlers}
        >
          {/* Grid lines */}
          {yTicks.map((tick) => (
            <View
              key={`grid-${tick}`}
              style={[s.gridLine, { top: ((yMax - tick) / yRange) * CHART_H, backgroundColor: palette.liftGrid }]}
            />
          ))}

          {/* Area fill */}
          {plotPts.map((pt, i) => (
            <View
              key={`fill-${i}`}
              style={[s.fillBar, { left: pt.x - 3, top: pt.y, bottom: 0, backgroundColor: palette.liftFill }]}
            />
          ))}

          {/* Active vertical rule */}
          {activePlotPt ? (
            <View style={[s.activeRule, { left: activePlotPt.x - 0.5 }]} />
          ) : null}

          {/* Line segments */}
          {plotPts.slice(0, -1).map((pt, i) => {
            const nx = plotPts[i + 1];
            const dx = nx.x - pt.x, dy = nx.y - pt.y;
            const len = Math.sqrt(dx * dx + dy * dy);
            return (
              <View
                key={`seg-${i}`}
                style={[s.lineSeg, {
                  width: len,
                  left: (pt.x + nx.x) / 2 - len / 2,
                  top: (pt.y + nx.y) / 2 - 1.5,
                  backgroundColor: lineColor,
                  transform: [{ rotateZ: `${Math.atan2(dy, dx)}rad` }],
                }]}
              />
            );
          })}

          {/* Data points */}
          {plotPts.map((pt, i) => {
            const isAct = i === activeIdx;
            return (
              <View
                key={`dot-${i}`}
                style={[s.dot, {
                  left: pt.x - 5, top: pt.y - 5,
                  backgroundColor: isAct ? theme.colors.background : lineColor,
                  borderColor: lineColor,
                  transform: [{ scale: isAct ? 1.5 : 1 }],
                }]}
              />
            );
          })}
        </View>
      </View>

      {/* X-axis labels */}
      <View style={{ flexDirection: "row", marginLeft: 50 }}>
        <View style={[s.xAxis, { height: 26 }]}>
          {plotPts.map((pt, i) =>
            xLabelIndices.has(i) ? (
              <Text key={`xl-${i}`} style={[s.xLabel, { left: pt.x - 20 }]} numberOfLines={1}>
                {displayPoints[i].label}
              </Text>
            ) : null,
          )}
        </View>
      </View>
    </View>
  );
}

export function StrengthProgressionSection({
  completedWorkouts,
  themeMode = "light",
  unitSystem = "imperial",
}: {
  completedWorkouts: CompletedWorkoutRecord[];
  themeMode?: ThemeMode;
  unitSystem?: MeasurementUnitSystem;
}) {
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;

  const { muscleGroups, exercisesByGroup, pointsBy } = useMemo(
    () => buildStrengthData(completedWorkouts),
    [completedWorkouts],
  );
  const availableGroups = useMemo(() => new Set(muscleGroups), [muscleGroups]);
  const [selGroup, setSelGroup] = useState<string | null>(null);
  const [selExercise, setSelExercise] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Auto-select the first muscle group that has logged data.
  useEffect(() => {
    if (selGroup && availableGroups.has(selGroup)) {
      return;
    }
    const firstWithData = STRENGTH_FILTER_GROUPS.find((group) =>
      availableGroups.has(group),
    );
    setSelGroup(firstWithData ?? null);
  }, [availableGroups, selGroup]);

  useEffect(() => { setSelExercise(null); }, [selGroup]);
  useEffect(() => {
    if (selGroup && !selExercise) {
      setSelExercise(exercisesByGroup[selGroup]?.[0] ?? null);
    }
  }, [selGroup, selExercise, exercisesByGroup]);

  const pts = selExercise ? (pointsBy[selExercise] ?? []) : [];
  const groupExs = selGroup ? (exercisesByGroup[selGroup] ?? []) : [];
  const prStats = useMemo(() => buildExercisePrStats(pts), [pts]);
  const s = strStyles(theme, palette);
  const hasAnyStrengthData = muscleGroups.length > 0;

  const orderedFilterGroups = useMemo(() => {
    const withData: (typeof STRENGTH_FILTER_GROUPS)[number][] = [];
    const placeholders: (typeof STRENGTH_FILTER_GROUPS)[number][] = [];
    for (const group of STRENGTH_FILTER_GROUPS) {
      if (availableGroups.has(group)) {
        withData.push(group);
      } else {
        placeholders.push(group);
      }
    }
    return [...withData, ...placeholders];
  }, [availableGroups]);

  const filterSection = (
    <View style={s.filterSection}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.filterPillRow}
      >
        {orderedFilterGroups.map((group) => {
          const isAvailable = availableGroups.has(group);
          const isActive = isAvailable && group === selGroup;
          return (
            <Pressable
              key={group}
              accessibilityRole="button"
              accessibilityState={{ disabled: !isAvailable, selected: isActive }}
              disabled={!isAvailable}
              onPress={() => setSelGroup(group)}
              style={[
                s.filterPill,
                isActive && s.filterPillActive,
                !isAvailable && s.filterPillDisabled,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  s.filterPillText,
                  isActive && s.filterPillTextActive,
                  !isAvailable && s.filterPillTextDisabled,
                ]}
              >
                {group}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {hasAnyStrengthData && selGroup && availableGroups.has(selGroup) ? (
        <Pressable onPress={() => setPickerOpen(true)} style={s.exPickerBtn}>
          <Text numberOfLines={1} style={s.exPickerText}>
            {selExercise ?? "Select exercise"}
          </Text>
          <Ionicons color={theme.colors.textMuted} name="chevron-down" size={16} />
        </Pressable>
      ) : null}
    </View>
  );

  if (!hasAnyStrengthData) {
    return (
      <View style={s.strengthSection}>
        <View style={s.sectionHeader}>
          <Text style={s.sectionEyebrow}>STRENGTH</Text>
          <Text style={s.sectionTitle}>Lift progression</Text>
        </View>
        {filterSection}
        <View style={s.emptyCard}>
          <View style={s.emptyIconWrap}>
            <Ionicons color={theme.colors.primary} name="trending-up-outline" size={26} />
          </View>
          <Text style={s.emptyTitle}>No strength data yet</Text>
          <Text style={s.emptyBody}>
            Log weighted exercises to see your strength progression here.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={s.strengthSection}>
      <View style={s.sectionHeader}>
        <Text style={s.sectionEyebrow}>STRENGTH</Text>
        <Text style={s.sectionTitle}>Lift progression</Text>
      </View>
      {filterSection}

      {/* Stats + chart */}
      {pts.length > 0 && prStats ? (
        <>
          <StrengthPrHero
            exerciseName={selExercise ?? "Exercise"}
            stats={prStats}
            themeMode={themeMode}
            unitSystem={unitSystem}
          />

          <StrengthLineChart
            points={pts}
            themeMode={themeMode}
            unitSystem={unitSystem}
          />
        </>
      ) : selExercise ? (
        <View style={s.emptyCard}>
          <Text style={s.emptyBody}>No weighted sets logged for this exercise yet.</Text>
        </View>
      ) : null}

      {/* Exercise picker modal */}
      <FitFoModal animationType="slide" transparent visible={pickerOpen} onRequestClose={() => setPickerOpen(false)}>
        <View style={s.modalOuter}>
          <Pressable style={s.modalBackdrop} onPress={() => setPickerOpen(false)} />
          <View style={s.modalSheet}>
            <View style={s.modalHandle} />
            <Text style={s.modalTitle}>{selGroup ?? "All"} exercises</Text>
            <Text style={s.modalSubtitle}>Tap an exercise to view its strength progression.</Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {groupExs.map((ex) => {
                const isActive = ex === selExercise;
                return (
                  <View key={ex} style={s.modalRow}>
                    <Pressable
                      onPress={() => { setSelExercise(ex); setPickerOpen(false); }}
                      style={{ flex: 1 }}
                    >
                      <Text style={[s.modalRowText, isActive && s.modalRowTextActive]} numberOfLines={1}>
                        {ex}
                      </Text>
                    </Pressable>
                    {isActive ? <Ionicons color={theme.colors.primary} name="checkmark" size={18} /> : null}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </FitFoModal>
    </View>
  );
}

function strStyles(theme: ReturnType<typeof getTheme>, palette: ChartsPalette) {
  const isDark = theme.mode === "dark";
  const accent = theme.colors.primary;
  return StyleSheet.create({
    filterSection: {
      marginTop: 0,
      gap: 10,
    },
    strengthSection: {
      gap: 18,
    },
    sectionHeader: {
      gap: 6,
    },
    sectionEyebrow: {
      color: accent,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    sectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 22,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      lineHeight: 28,
    },
    filterPillRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 2,
    },
    filterPill: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: isDark ? "#1A1614" : theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    filterPillActive: {
      backgroundColor: accent,
      borderColor: accent,
    },
    filterPillDisabled: {
      opacity: 0.4,
    },
    filterPillText: {
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textSecondary,
      letterSpacing: -0.1,
    },
    filterPillTextActive: {
      color: "#fff",
    },
    filterPillTextDisabled: {
      color: theme.colors.textMuted,
    },
    exPickerBtn: {
      flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      paddingHorizontal: 16, paddingVertical: 13, borderRadius: 16,
      backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    exPickerText: { flex: 1, fontSize: 15, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textPrimary, letterSpacing: -0.2 },
    chartCard: {
      borderRadius: 20, backgroundColor: theme.colors.surface, padding: 14,
      borderWidth: 1, borderColor: theme.colors.borderSoft, ...theme.shadows.softCard,
    },
    tooltip: {
      position: "absolute", top: 0, width: 176, zIndex: 20,
      backgroundColor: isDark ? "#252220" : "#fff",
      borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10,
      borderWidth: 1, borderColor: theme.colors.borderSoft,
      ...theme.shadows.card,
    },
    tooltipDate: { fontSize: 11, fontFamily: "Satoshi-Bold", fontWeight: "800", color: accent, marginBottom: 3 },
    tooltipSet: { fontSize: 13, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textPrimary },
    tooltipE1RM: { fontSize: 11, fontFamily: "Satoshi-Medium", color: theme.colors.textSecondary, marginTop: 2 },
    yAxis: { width: 44, position: "relative" },
    yLabel: { position: "absolute", left: 0, width: 40, fontSize: 10, fontFamily: "Satoshi-Medium", color: theme.colors.textMuted, textAlign: "right" },
    plotArea: { flex: 1, position: "relative" },
    gridLine: { position: "absolute", left: 0, right: 0, height: 1 },
    fillBar: { position: "absolute", width: 6, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
    activeRule: { position: "absolute", top: 0, bottom: 0, width: 1, backgroundColor: isDark ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.1)" },
    lineSeg: { position: "absolute", height: 2.5, borderRadius: 999 },
    dot: { position: "absolute", width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
    xAxis: { flex: 1, position: "relative", marginTop: 6 },
    xLabel: { position: "absolute", fontSize: 9, fontFamily: "Satoshi-Medium", color: theme.colors.textMuted, width: 40, textAlign: "center" },
    emptyCard: {
      borderRadius: 18,
      paddingHorizontal: 28,
      paddingVertical: 40,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      alignItems: "center",
      gap: 10,
    },
    emptyIconWrap: {
      width: 68,
      height: 68,
      borderRadius: 34,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: isDark
        ? "rgba(255, 111, 34, 0.28)"
        : "rgba(255, 111, 34, 0.22)",
      marginBottom: 6,
    },
    emptyTitle: {
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      color: theme.colors.textPrimary,
      letterSpacing: -0.3,
      textAlign: "center",
    },
    emptyBody: {
      fontSize: 14,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      color: theme.colors.textSecondary,
      textAlign: "center",
    },
    modalOuter: { flex: 1, justifyContent: "flex-end" },
    modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.5)" },
    modalSheet: {
      backgroundColor: isDark ? "#1c1917" : theme.colors.surface, borderTopLeftRadius: 24,
      borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: 40, paddingTop: 12,
      borderTopWidth: 1, borderColor: theme.colors.borderSoft, maxHeight: "70%",
    },
    modalHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: theme.colors.borderSoft, alignSelf: "center", marginBottom: 18 },
    modalTitle: { fontSize: 17, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textPrimary, marginBottom: 4, letterSpacing: -0.3 },
    modalSubtitle: { fontSize: 12, fontFamily: "Satoshi-Medium", color: theme.colors.textMuted, marginBottom: 12, lineHeight: 17 },
    modalRow: {
      flexDirection: "row", alignItems: "center",
      paddingVertical: 12, paddingHorizontal: 4,
      borderBottomWidth: 1, borderBottomColor: theme.colors.borderSoft,
      gap: 4,
    },
    modalRowActive: {},
    modalRowText: { flex: 1, fontSize: 15, fontFamily: "Satoshi-Bold", fontWeight: "700", color: theme.colors.textSecondary },
    modalRowTextActive: { color: theme.colors.textPrimary },
  });
}

export function ProgressChartsScreen({
  accessToken = null,
  bodyWeightError,
  completedWorkouts,
  error,
  isLoading,
  isSubmittingWeightEntry,
  onAddWeightEntry,
  onRetry,
  profile,
  themeMode = "light",
  unitSystem = "imperial",
  weightEntries,
}: ProgressChartsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const topInset = useScreenTopInset(24);
  const { streakDays, isLoading: streakLoading } = useCurrentUserStreak(
    accessToken,
    completedWorkouts,
    profile.id,
  );
  const [activeLift, setActiveLift] = useState<LiftKey>("bench");
  const [timeRange, setTimeRange] = useState<ChartsTimeRange>("7d");
  const [activeSection, setActiveSection] = useState<ChartsSection>("overview");
  const [isAddWeightVisible, setIsAddWeightVisible] = useState(false);
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const styles = themeMode === "dark" ? DARK_STYLES : LIGHT_STYLES;

  const filteredWorkouts = useMemo(
    () => filterWorkoutsByRange(completedWorkouts, timeRange),
    [completedWorkouts, timeRange],
  );
  const filteredWeightEntries = useMemo(() => {
    const history = buildWeightHistory(weightEntries, profile);
    return filterWeightEntriesByRange(history, timeRange);
  }, [profile, timeRange, weightEntries]);

  const todaySummary = useMemo(
    () => buildTodaySummary(completedWorkouts),
    [completedWorkouts],
  );
  const todayHourlySeries = useMemo(
    () => buildTodayHourlySeries(completedWorkouts),
    [completedWorkouts],
  );

  const liftPoints = buildLiftPoints(filteredWorkouts);
  const personalRecords = buildPersonalRecords(buildLiftPoints(completedWorkouts));
  const activeLiftSeries = buildLiftChartSeries(liftPoints[activeLift]);
  const volumeSeries = useMemo(
    () => buildVolumeSeriesForRange(filteredWorkouts, timeRange),
    [filteredWorkouts, timeRange],
  );
  const volumeValues = volumeSeries.values;
  const currentPeriodVolume =
    timeRange === "today"
      ? todaySummary.volume
      : volumeValues.reduce((total, value) => total + value, 0);
  const previousPeriodVolume =
    volumeValues.length > 1 ? volumeValues[volumeValues.length - 2] : 0;

  const weightSeries = buildWeightChartSeries(filteredWeightEntries);
  const weightChange = buildWeightChange(filteredWeightEntries);
  const totalSets = filteredWorkouts.reduce((count, workout) => {
    return count + getCompletedWorkoutSetCount(workout.exercises);
  }, 0);
  const consistencyStats = [
    {
      label: "DAY STREAK",
      value: streakLoading && accessToken ? "—" : `${streakDays}`,
    },
    { label: "SESSIONS", value: `${filteredWorkouts.length}` },
    { label: "TOTAL SETS", value: `${totalSets}` },
  ];

  return (
    <ChartsThemeContext.Provider value={{ palette, styles, theme }}>
      <>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: topInset, paddingBottom: tabBarScrollPad },
          ]}
          showsVerticalScrollIndicator={false}
          style={styles.container}
        >
          <View style={styles.header}>
            <Text style={styles.eyebrow}>PROGRESS</Text>
            <Text style={styles.pageTitle}>
              Your <Text style={styles.pageTitleAccent}>Charts.</Text>
            </Text>
          </View>

          {!isLoading ? (
            <View style={styles.section}>
              <ChartsFilterBar activeRange={timeRange} onChangeRange={setTimeRange} />
              <ChartsSectionNav
                activeSection={activeSection}
                onChangeSection={setActiveSection}
              />
            </View>
          ) : null}

          {isLoading ? (
            <View style={styles.section}>
              <FeedbackCard
                body="Pulling your workout logs and body weight history from your account."
                isLoading
                title="Loading progress data"
              />
            </View>
          ) : null}

          {!isLoading && error ? (
            <View style={styles.section}>
              <FeedbackCard
                actionLabel="Try Again"
                body={error}
                onAction={onRetry}
                title="Some progress data could not load"
              />
            </View>
          ) : null}

          {!isLoading && activeSection === "overview" ? (
            <>
              <View style={styles.section}>
                <SectionHeader
                  hint="Always reflects today, no matter which time filter is selected."
                  title="Today"
                />
                <TodayActivityCard
                  hourlySeries={todayHourlySeries}
                  summary={todaySummary}
                />
              </View>

              <View style={styles.section}>
                <SectionHeader title="In this range" />
                <View style={styles.statRow}>
                  {consistencyStats.map((stat) => (
                    <StatCard key={stat.label} label={stat.label} value={stat.value} />
                  ))}
                </View>
              </View>

              {timeRange !== "today" ? (
                <View style={styles.section}>
                  <SectionHeader title={volumeSeriesTitle(timeRange)} />
                  <PeriodVolumeCard
                    currentVolume={currentPeriodVolume}
                    previousVolume={previousPeriodVolume}
                    range={timeRange}
                    series={volumeSeries}
                  />
                </View>
              ) : null}
            </>
          ) : null}

          {!isLoading && activeSection === "lifts" ? (
            <>
              <View style={styles.section}>
                <SectionHeader title="Your Best PRs" hint="All-time bests" />
                <View style={styles.prGrid}>
                  {LIFT_META.map((lift) => (
                    <PRCard key={lift.key} {...personalRecords[lift.key]} />
                  ))}
                </View>
              </View>

              <View style={styles.section}>
                <SectionHeader title="Lift Progress" />
                <LiftProgressCard
                  activeLift={activeLift}
                  onChangeLift={setActiveLift}
                  series={activeLiftSeries}
                />
              </View>
            </>
          ) : null}

          {!isLoading && activeSection === "volume" ? (
            <View style={styles.section}>
              <SectionHeader title={volumeSeriesTitle(timeRange)} />
              <PeriodVolumeCard
                currentVolume={currentPeriodVolume}
                previousVolume={previousPeriodVolume}
                range={timeRange}
                series={volumeSeries}
              />
            </View>
          ) : null}

          {!isLoading && activeSection === "body" ? (
            <View style={styles.section}>
              <SectionHeader title="Weight Tracking" />
              <WeightTrackingCard
                currentWeight={weightChange?.current ?? null}
                delta={weightChange?.delta ?? null}
                isSubmitting={isSubmittingWeightEntry}
                onAddPointPress={() => setIsAddWeightVisible(true)}
                series={weightSeries}
              />
            </View>
          ) : null}

          {!isLoading && activeSection === "strength" ? (
            <View style={styles.section}>
              <SectionHeader title="Strength Progression" />
              <StrengthProgressionSection
                completedWorkouts={filteredWorkouts}
                themeMode={themeMode}
                unitSystem={unitSystem}
              />
            </View>
          ) : null}
        </ScrollView>

        <AddWeightPointModal
          error={bodyWeightError}
          isSubmitting={isSubmittingWeightEntry}
          onClose={() => setIsAddWeightVisible(false)}
          onSubmit={onAddWeightEntry}
          visible={isAddWeightVisible}
        />
      </>
    </ChartsThemeContext.Provider>
  );
}
