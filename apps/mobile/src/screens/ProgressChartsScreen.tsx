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
  Alert,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getCompletedWorkoutSetCount,
  getCompletedWorkoutVolume,
} from "../lib/fitfo";
import { useTabBarScrollPadding } from "../lib/tabBarLayout";
import { getTheme, type ThemeMode } from "../theme";
import type {
  BodyWeightEntryRecord,
  CompletedWorkoutRecord,
  UserProfile,
} from "../types";

type LiftKey = "bench" | "squat" | "deadlift" | "ohp";

interface ProgressChartsScreenProps {
  bodyWeightError: string | null;
  completedWorkouts: CompletedWorkoutRecord[];
  error: string | null;
  isLoading: boolean;
  isSubmittingWeightEntry: boolean;
  onAddWeightEntry: (weightLbs: number) => Promise<void> | void;
  onRetry: () => void;
  profile: UserProfile;
  themeMode?: ThemeMode;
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
  const sortedEntries = [...weightEntries].sort((left, right) => {
    return (
      new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime()
    );
  });
  const hasOnboardingPoint = sortedEntries.some((entry) => entry.source === "onboarding");

  if (!hasOnboardingPoint && profile.onboarding) {
    sortedEntries.unshift({
      id: `onboarding-${profile.id}`,
      user_id: profile.id,
      weight_lbs: profile.onboarding.weight_lbs,
      source: "onboarding",
      recorded_at:
        profile.onboarding.completed_at ||
        profile.onboarding.created_at ||
        profile.created_at ||
        new Date().toISOString(),
      created_at: profile.onboarding.created_at,
      updated_at: profile.onboarding.updated_at,
    });
  }

  return sortedEntries.sort((left, right) => {
    return new Date(left.recorded_at).getTime() - new Date(right.recorded_at).getTime();
  });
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
): ChartSeries {
  const weekCount = 8;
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

function buildDayStreak(workouts: CompletedWorkoutRecord[]) {
  if (!workouts.length) {
    return 0;
  }

  const uniqueDays = Array.from(
    new Set(
      workouts.map((workout) => {
        const date = new Date(workout.completed_at);
        const month = `${date.getMonth() + 1}`.padStart(2, "0");
        const day = `${date.getDate()}`.padStart(2, "0");
        return `${date.getFullYear()}-${month}-${day}`;
      }),
    ),
  ).sort((left, right) => {
    return new Date(right).getTime() - new Date(left).getTime();
  });

  let streak = 1;
  for (let index = 1; index < uniqueDays.length; index += 1) {
    const previous = new Date(uniqueDays[index - 1]);
    const current = new Date(uniqueDays[index]);
    const difference = Math.round(
      (previous.getTime() - current.getTime()) / (1000 * 60 * 60 * 24),
    );

    if (difference !== 1) {
      break;
    }

    streak += 1;
  }

  return streak;
}

function SectionHeader({ title }: { title: string }) {
  const { styles } = useChartsTheme();
  return <Text style={styles.sectionTitle}>{title}</Text>;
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
    <Modal animationType="fade" transparent visible={visible} onRequestClose={onClose}>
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
    </Modal>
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

// ─── Strength Progression ─────────────────────────────────────────────────────

type StrMuscleGroup = "Chest" | "Back" | "Shoulders" | "Arms" | "Legs" | "Core" | "Other";

// ── Step 1 — clean up the raw name before any lookup ─────────────────────────
// Expands abbreviations, normalises plurals and minor typos.
// Does NOT strip "single arm", "incline", etc. — those stay in the canonical.
// Only strips pure body-position prefixes (seated / standing / lying …) from
// the START of the name because they never change the primary muscle trained.

const ABBREV_RULES: Array<[RegExp, string]> = [
  [/\bDB\b/gi,              "Dumbbell"],
  [/\bBB\b/gi,              "Barbell"],
  [/\bKB\b/gi,              "Kettlebell"],
  [/\bDumbell(s)?\b/gi,     "Dumbbell"],
  [/\bDumbbells?\b/gi,      "Dumbbell"],
  [/\bBarbells?\b/gi,       "Barbell"],
  [/\bEZ[-\s]?Bar\b/gi,     "EZ Bar"],
  [/\bSmith\s+Machine\b/gi, "Smith Machine"],
  [/\bMach\.\b/gi,          "Machine"],
  [/\bCbl\b/gi,             "Cable"],
  [/\bSgl\b/gi,             "Single"],
];

// Only leading body-position words — NOT "single arm", "incline", "decline"
const POSITION_PREFIX = /^(seated|standing|lying|supine|prone|kneeling)\s+/i;

function cleanRawName(raw: string): string {
  let s = raw.trim();
  for (const [re, rep] of ABBREV_RULES) s = s.replace(re, rep);
  // Strip position prefix(es) that stack (e.g. "Seated Lying …")
  let prev = "";
  while (prev !== s) { prev = s; s = s.replace(POSITION_PREFIX, ""); }
  return s.replace(/\s+/g, " ").trim();
}

// Produce a lowercase lookup key used ONLY for alias map matching.
function aliasKey(raw: string): string {
  return cleanRawName(raw)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")  // punctuation → space
    .replace(/\s+/g, " ")
    .trim();
}

function toTitleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// ── Step 2 — alias map (exact / near-exact matching) ──────────────────────────
// Entries: [alias string (raw, will be run through aliasKey()), canonicalName, group]
// Order within a group doesn't matter — all get compiled into the map.
// Equipment variations are SEPARATE entries so they stay distinct charts.
// Spell-variants / phrasing variants point to the same canonical.

const ALIAS_ENTRIES: Array<[string, string, StrMuscleGroup]> = [
  // ── Chest ──────────────────────────────────────────────────────────────────
  ["Pec Dec",                 "Pec Deck",           "Chest"],
  ["Pec Deck",                "Pec Deck",           "Chest"],
  ["Peck Deck",               "Pec Deck",           "Chest"],
  ["Pec Deck Machine",        "Pec Deck",           "Chest"],
  ["Butterfly Machine",       "Pec Deck",           "Chest"],
  ["Machine Chest Fly",       "Pec Deck",           "Chest"],
  ["Machine Fly",             "Pec Deck",           "Chest"],
  ["Chest Fly Machine",       "Pec Deck",           "Chest"],
  ["Push Up",                 "Push Up",            "Chest"],
  ["Push-Up",                 "Push Up",            "Chest"],
  ["Pushup",                  "Push Up",            "Chest"],
  ["Cable Fly",               "Cable Fly",          "Chest"],
  ["Cable Crossover",         "Cable Crossover",    "Chest"],
  ["Cable Cross",             "Cable Crossover",    "Chest"],
  ["Chest Fly",               "Dumbbell Chest Fly", "Chest"],
  ["Dumbbell Fly",            "Dumbbell Chest Fly", "Chest"],
  ["Flat Dumbbell Fly",       "Dumbbell Chest Fly", "Chest"],

  // ── Arms — Cable Tricep Extension cluster ───────────────────────────────────
  // "Cable Extension" alone defaults to tricep (most common usage).
  // If the user has a leg cable extension, the name will contain "leg".
  ["Cable Extension",             "Cable Tricep Extension", "Arms"],
  ["Single Arm Cable Extension",  "Cable Tricep Extension", "Arms"],
  ["Cable Tricep Extension Single Arm", "Cable Tricep Extension", "Arms"],
  ["Cable Tricep Extension",      "Cable Tricep Extension", "Arms"],
  ["Cable Triceps Extension",     "Cable Tricep Extension", "Arms"],
  ["Tricep Cable Extension",      "Cable Tricep Extension", "Arms"],
  ["Cable Overhead Extension",    "Cable Tricep Extension", "Arms"],
  ["Overhead Cable Extension",    "Cable Tricep Extension", "Arms"],
  ["Overhead Extension",          "Cable Tricep Extension", "Arms"],
  ["Cable Overhead Tricep",       "Cable Tricep Extension", "Arms"],
  // Tricep Pushdown cluster
  ["Tricep Pushdown",             "Tricep Pushdown", "Arms"],
  ["Triceps Pushdown",            "Tricep Pushdown", "Arms"],
  ["Cable Pushdown",              "Tricep Pushdown", "Arms"],
  ["Rope Pushdown",               "Tricep Pushdown", "Arms"],
  ["Rope Tricep Pushdown",        "Tricep Pushdown", "Arms"],
  ["V Bar Pushdown",              "Tricep Pushdown", "Arms"],
  ["Bar Pushdown",                "Tricep Pushdown", "Arms"],
  // Skull crusher cluster
  ["Skull Crusher",               "Skull Crusher",   "Arms"],
  ["Skull Crushers",              "Skull Crusher",   "Arms"],
  ["EZ Bar Skull Crusher",        "Skull Crusher",   "Arms"],
  ["Lying Tricep Extension",      "Skull Crusher",   "Arms"],
  // Overhead Tricep Extension (dumbbell)
  ["Overhead Tricep Extension",   "Overhead Tricep Extension", "Arms"],
  ["Dumbbell Overhead Extension", "Overhead Tricep Extension", "Arms"],
  // Dips
  ["Tricep Dip",                  "Dip",             "Arms"],
  ["Tricep Dips",                 "Dip",             "Arms"],
  ["Bench Dip",                   "Dip",             "Arms"],
  ["Dip",                         "Dip",             "Arms"],
  ["Dips",                        "Dip",             "Arms"],
  // Curls
  ["Hammer Curl",                 "Hammer Curl",     "Arms"],
  ["Hammer Curls",                "Hammer Curl",     "Arms"],
  ["Dumbbell Hammer Curl",        "Hammer Curl",     "Arms"],
  ["Preacher Curl",               "Preacher Curl",   "Arms"],
  ["Preacher Curls",              "Preacher Curl",   "Arms"],
  ["EZ Bar Curl",                 "EZ Bar Curl",     "Arms"],
  ["EZ Curl",                     "EZ Bar Curl",     "Arms"],
  ["Barbell Curl",                "Barbell Curl",    "Arms"],
  ["Straight Bar Curl",           "Barbell Curl",    "Arms"],
  ["Dumbbell Curl",               "Dumbbell Curl",   "Arms"],
  ["Dumbbell Bicep Curl",         "Dumbbell Curl",   "Arms"],
  ["Alternating Dumbbell Curl",   "Dumbbell Curl",   "Arms"],
  ["Cable Curl",                  "Cable Curl",      "Arms"],
  ["Cable Bicep Curl",            "Cable Curl",      "Arms"],
  ["Concentration Curl",          "Concentration Curl", "Arms"],

  // ── Shoulders ───────────────────────────────────────────────────────────────
  ["Lateral Raise",               "Lateral Raise",            "Shoulders"],
  ["Side Lateral Raise",          "Lateral Raise",            "Shoulders"],
  ["Side Raise",                  "Lateral Raise",            "Shoulders"],
  ["Dumbbell Lateral Raise",      "Dumbbell Lateral Raise",   "Shoulders"],
  ["Cable Lateral Raise",         "Cable Lateral Raise",      "Shoulders"],
  ["Single Arm Lateral Raise",    "Single Arm Lateral Raise", "Shoulders"],
  ["Rear Delt Fly",               "Rear Delt Fly",            "Shoulders"],
  ["Rear Fly",                    "Rear Delt Fly",            "Shoulders"],
  ["Reverse Fly",                 "Rear Delt Fly",            "Shoulders"],
  ["Dumbbell Rear Delt Fly",      "Rear Delt Fly",            "Shoulders"],
  ["Machine Rear Delt Fly",       "Machine Rear Delt Fly",    "Shoulders"],
  ["Pec Deck Rear Delt",          "Machine Rear Delt Fly",    "Shoulders"],
  ["Face Pull",                   "Face Pull",                "Shoulders"],
  ["Face Pulls",                  "Face Pull",                "Shoulders"],
  ["Front Raise",                 "Front Raise",              "Shoulders"],
  ["Dumbbell Front Raise",        "Front Raise",              "Shoulders"],
  ["Upright Row",                 "Upright Row",              "Shoulders"],
  ["Barbell Upright Row",         "Upright Row",              "Shoulders"],
  ["Dumbbell Upright Row",        "Upright Row",              "Shoulders"],
  ["Arnold Press",                "Arnold Press",             "Shoulders"],

  // ── Back ───────────────────────────────────────────────────────────────────
  ["Lat Pulldown",                "Lat Pulldown",             "Back"],
  ["Cable Pulldown",              "Lat Pulldown",             "Back"],
  ["Wide Grip Pulldown",          "Lat Pulldown",             "Back"],
  ["Close Grip Pulldown",         "Lat Pulldown",             "Back"],
  ["Pull Up",                     "Pull Up",                  "Back"],
  ["Pull-Up",                     "Pull Up",                  "Back"],
  ["Pullup",                      "Pull Up",                  "Back"],
  ["Chin Up",                     "Chin Up",                  "Back"],
  ["Chin-Up",                     "Chin Up",                  "Back"],
  ["Chinup",                      "Chin Up",                  "Back"],
  ["Seated Cable Row",            "Cable Row",                "Back"],
  ["Cable Row",                   "Cable Row",                "Back"],
  ["Low Row",                     "Cable Row",                "Back"],
  ["Low Cable Row",               "Cable Row",                "Back"],
  ["Chest Supported Row",         "Chest Supported Row",      "Back"],
  ["Chest Supported Dumbbell Row","Chest Supported Row",      "Back"],
  ["Barbell Row",                 "Barbell Row",              "Back"],
  ["Bent Over Row",               "Barbell Row",              "Back"],
  ["Bent Over Barbell Row",       "Barbell Row",              "Back"],
  ["Pendlay Row",                 "Barbell Row",              "Back"],
  ["Dumbbell Row",                "Dumbbell Row",             "Back"],
  ["Single Arm Dumbbell Row",     "Dumbbell Row",             "Back"],
  ["T Bar Row",                   "T-Bar Row",                "Back"],
  ["T-Bar Row",                   "T-Bar Row",                "Back"],
  ["Machine Row",                 "Machine Row",              "Back"],
  ["Shrug",                       "Shrug",                    "Back"],
  ["Barbell Shrug",               "Shrug",                    "Back"],
  ["Dumbbell Shrug",              "Shrug",                    "Back"],
  ["Hyperextension",              "Hyperextension",           "Back"],
  ["Back Extension",              "Hyperextension",           "Back"],
  ["Rack Pull",                   "Rack Pull",                "Back"],
  ["RDL",                         "Romanian Deadlift",        "Back"],
  ["Romanian Deadlift",           "Romanian Deadlift",        "Back"],
  ["Stiff Leg Deadlift",          "Romanian Deadlift",        "Back"],

  // ── Legs ───────────────────────────────────────────────────────────────────
  ["Squat",                       "Squat",                    "Legs"],
  ["Back Squat",                  "Squat",                    "Legs"],
  ["Barbell Squat",               "Squat",                    "Legs"],
  ["Dumbbell Squat",              "Dumbbell Squat",           "Legs"],
  ["Goblet Squat",                "Goblet Squat",             "Legs"],
  ["Front Squat",                 "Front Squat",              "Legs"],
  ["Hack Squat",                  "Hack Squat",               "Legs"],
  ["Smith Machine Squat",         "Smith Machine Squat",      "Legs"],
  ["Leg Press",                   "Leg Press",                "Legs"],
  ["Leg Extension",               "Leg Extension",            "Legs"],
  ["Cable Leg Extension",         "Leg Extension",            "Legs"],
  ["Leg Curl",                    "Leg Curl",                 "Legs"],
  ["Hamstring Curl",              "Leg Curl",                 "Legs"],
  ["Lying Leg Curl",              "Leg Curl",                 "Legs"],
  ["Lunge",                       "Lunge",                    "Legs"],
  ["Dumbbell Lunge",              "Lunge",                    "Legs"],
  ["Walking Lunge",               "Lunge",                    "Legs"],
  ["Split Squat",                 "Split Squat",              "Legs"],
  ["Bulgarian Split Squat",       "Split Squat",              "Legs"],
  ["Hip Thrust",                  "Hip Thrust",               "Legs"],
  ["Barbell Hip Thrust",          "Hip Thrust",               "Legs"],
  ["Glute Bridge",                "Glute Bridge",             "Legs"],
  ["Calf Raise",                  "Calf Raise",               "Legs"],
  ["Standing Calf Raise",         "Calf Raise",               "Legs"],
  ["Deadlift",                    "Deadlift",                 "Legs"],

  // ── Core ──────────────────────────────────────────────────────────────────
  ["Crunch",                      "Crunch",                   "Core"],
  ["Crunches",                    "Crunch",                   "Core"],
  ["Cable Crunch",                "Cable Crunch",             "Core"],
  ["Plank",                       "Plank",                    "Core"],
  ["Side Plank",                  "Side Plank",               "Core"],
  ["Sit Up",                      "Sit Up",                   "Core"],
  ["Sit-Up",                      "Sit Up",                   "Core"],
  ["Russian Twist",               "Russian Twist",            "Core"],
  ["Leg Raise",                   "Leg Raise",                "Core"],
  ["Hanging Leg Raise",           "Hanging Leg Raise",        "Core"],
  ["Hanging Knee Raise",          "Hanging Leg Raise",        "Core"],
  ["Ab Rollout",                  "Ab Rollout",               "Core"],
  ["Ab Wheel",                    "Ab Rollout",               "Core"],
  ["Mountain Climber",            "Mountain Climber",         "Core"],
  ["Mountain Climbers",           "Mountain Climber",         "Core"],
];

// Compile to a Map at module init — O(1) lookups at runtime.
const ALIAS_MAP = new Map<string, { canonicalName: string; group: StrMuscleGroup }>();
for (const [raw, canonical, group] of ALIAS_ENTRIES) {
  ALIAS_MAP.set(aliasKey(raw), { canonicalName: canonical, group });
}

// ── Step 3 — keyword fallback for names not in the alias map ─────────────────
// Rules are checked in declaration order; first match wins.
// Shoulders is checked before Back to prevent "lateral" matching the "lat" rule.
// Each test operates on the fully cleaned (lowercase) canonical string.

function wordBoundary(text: string, word: string): boolean {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${esc}([^a-z]|$)`).test(text);
}

const KEYWORD_RULES: Array<{ group: StrMuscleGroup; test: (l: string) => boolean }> = [
  {
    group: "Shoulders",
    test: (l) =>
      l.includes("lateral raise") || l.includes("front raise") ||
      l.includes("rear delt") || l.includes("face pull") ||
      l.includes("upright row") || l.includes("overhead press") ||
      l.includes("military press") || l.includes("arnold press") ||
      l.includes("ohp") || l.includes("shoulder"),
  },
  {
    group: "Chest",
    test: (l) =>
      l.includes("bench press") || l.includes("chest press") ||
      l.includes("incline press") || l.includes("decline press") ||
      l.includes("chest fly") || l.includes("dumbbell fly") ||
      l.includes("cable fly") || l.includes("cable crossover") ||
      l.includes("pec deck") || l.includes("push-up") || l.includes("pushup") ||
      (l.includes("chest") && !l.includes("chest supported") && !l.includes("chest-supported")),
  },
  {
    group: "Core",
    // Core before Back/Legs: "leg raise" should be Core not Legs
    test: (l) =>
      l.includes("crunch") || l.includes("plank") ||
      l.includes("sit-up") || l.includes("sit up") ||
      l.includes("russian twist") || l.includes("leg raise") ||
      l.includes("ab rollout") || l.includes("mountain climber") ||
      l.includes("hanging knee") ||
      wordBoundary(l, "abs") || wordBoundary(l, "core"),
  },
  {
    group: "Arms",
    test: (l) =>
      l.includes("tricep") || l.includes("bicep") ||
      l.includes("skull crusher") || l.includes("pushdown") ||
      l.includes("close grip bench") ||
      wordBoundary(l, "curl") || wordBoundary(l, "dip"),
  },
  {
    group: "Back",
    test: (l) =>
      wordBoundary(l, "lat") ||       // "lat pulldown" but NOT "lateral"
      l.includes("pulldown") || l.includes("pull-up") || l.includes("pull up") ||
      l.includes("pullup") || l.includes("chin-up") || l.includes("chin up") ||
      l.includes("row") ||            // seated row, cable row, etc. (upright row caught by Shoulders first)
      l.includes("hyperextension") || l.includes("good morning") ||
      wordBoundary(l, "shrug") || wordBoundary(l, "trap") ||
      l.includes("rdl") || l.includes("romanian") || l.includes("rack pull") ||
      l.includes("pullover") || wordBoundary(l, "back"),
  },
  {
    group: "Legs",
    test: (l) =>
      l.includes("squat") || l.includes("leg press") || l.includes("lunge") ||
      l.includes("leg curl") || l.includes("leg extension") ||
      l.includes("hip thrust") || l.includes("glute bridge") ||
      l.includes("calf raise") || l.includes("step up") || l.includes("box jump") ||
      l.includes("deadlift") || l.includes("hamstring") ||
      wordBoundary(l, "quad") || wordBoundary(l, "glute") || wordBoundary(l, "calf"),
  },
];

// ── Public entry point ────────────────────────────────────────────────────────
function normalizeExerciseForAnalytics(rawName: string): {
  canonicalName: string;
  primaryMuscleGroup: StrMuscleGroup;
} {
  const cleaned = cleanRawName(rawName);
  const key = aliasKey(rawName);

  // Phase 1: exact alias lookup — try raw key then cleaned key
  const hit = ALIAS_MAP.get(key) ?? ALIAS_MAP.get(aliasKey(cleaned));
  if (hit) return { canonicalName: hit.canonicalName, primaryMuscleGroup: hit.group };

  // Phase 2: derive a tidy display name + keyword classify
  const displayName = toTitleCase(cleaned);
  const lower = cleaned.toLowerCase();
  for (const { group, test } of KEYWORD_RULES) {
    if (test(lower)) return { canonicalName: displayName, primaryMuscleGroup: group };
  }

  return { canonicalName: displayName, primaryMuscleGroup: "Other" };
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function computeE1RM(weight: number, reps: number): number {
  return weight * (1 + reps / 30);
}

function formatStrDate(iso: string): string {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const [, m, d] = iso.split("-");
  return `${MONTHS[(parseInt(m, 10) || 1) - 1]} ${parseInt(d, 10)}`;
}

interface StrPoint {
  date: string;
  label: string;
  e1rm: number;
  weight: number;
  reps: number;
}

function buildStrengthData(
  workouts: CompletedWorkoutRecord[],
  overrides: Record<string, StrMuscleGroup> = {},
) {
  // canonical name → date → best {e1rm, weight, reps}
  const exMap = new Map<string, { group: StrMuscleGroup; dates: Map<string, { e1rm: number; weight: number; reps: number }> }>();

  for (const w of workouts) {
    const date = w.completed_at.slice(0, 10);
    for (const ex of w.exercises) {
      const { canonicalName, primaryMuscleGroup } = normalizeExerciseForAnalytics(ex.name);
      const resolvedGroup = overrides[canonicalName] ?? primaryMuscleGroup;
      if (!exMap.has(canonicalName)) {
        exMap.set(canonicalName, { group: resolvedGroup, dates: new Map() });
      } else {
        // If an override was applied after initial insertion, update the group.
        exMap.get(canonicalName)!.group = resolvedGroup;
      }
      const entry = exMap.get(canonicalName)!;
      for (const set of ex.sets) {
        if (!set.completed) continue;
        const weight = parseFloat(set.loggedWeight);
        const reps = parseInt(set.loggedReps, 10);
        if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(reps) || reps <= 0) continue;
        const e1rm = computeE1RM(weight, reps);
        const prev = entry.dates.get(date);
        if (!prev || e1rm > prev.e1rm) entry.dates.set(date, { e1rm, weight, reps });
      }
    }
  }

  const byGroup: Record<string, Set<string>> = {};
  const pointsBy: Record<string, StrPoint[]> = {};

  for (const [canonical, { group, dates }] of exMap) {
    if (dates.size === 0) continue;
    if (!byGroup[group]) byGroup[group] = new Set();
    byGroup[group].add(canonical);
    pointsBy[canonical] = Array.from(dates.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, d]) => ({
        date,
        label: formatStrDate(date),
        e1rm: Math.round(d.e1rm * 10) / 10,
        weight: d.weight,
        reps: d.reps,
      }));
  }

  const GROUP_ORDER: StrMuscleGroup[] = ["Chest","Back","Shoulders","Legs","Arms","Core","Other"];
  const muscleGroups = Object.keys(byGroup).sort(
    (a, b) => GROUP_ORDER.indexOf(a as StrMuscleGroup) - GROUP_ORDER.indexOf(b as StrMuscleGroup),
  );
  const exercisesByGroup: Record<string, string[]> = {};
  for (const g of muscleGroups) {
    exercisesByGroup[g] = Array.from(byGroup[g]).sort();
  }

  return { muscleGroups, exercisesByGroup, pointsBy };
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
}: {
  points: StrPoint[];
  themeMode?: ThemeMode;
}) {
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const [plotWidth, setPlotWidth] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const plotWidthRef = useRef(0);
  const accent = theme.colors.primary;
  const CHART_H = 180;

  const values = points.map((p) => p.e1rm);
  const yTicks = buildStrYTicks(values);
  const yMin = yTicks[0] ?? 0;
  const yMax = yTicks[yTicks.length - 1] ?? 1;
  const yRange = yMax - yMin || 1;

  const getPlotPts = useCallback((w: number) =>
    points.map((_, i) => ({
      x: (i / Math.max(points.length - 1, 1)) * w,
      y: ((yMax - points[i].e1rm) / yRange) * CHART_H,
    })),
    [points, yMax, yRange],
  );

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        const w = plotWidthRef.current;
        const pts = Array.from({ length: points.length }, (_, i) => (i / Math.max(points.length - 1, 1)) * w);
        const tx = e.nativeEvent.locationX;
        let best = 0, bestD = Infinity;
        pts.forEach((x, i) => { const d = Math.abs(x - tx); if (d < bestD) { bestD = d; best = i; } });
        setActiveIdx(best);
      },
      onPanResponderMove: (e) => {
        const w = plotWidthRef.current;
        const pts = Array.from({ length: points.length }, (_, i) => (i / Math.max(points.length - 1, 1)) * w);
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
  const activePt = activeIdx !== null ? points[activeIdx] : null;
  const activePlotPt = activeIdx !== null ? plotPts[activeIdx] : null;
  const s = strStyles(theme, palette);

  // X-axis: show ~5 evenly spaced labels
  const xLabelStep = Math.max(1, Math.floor(points.length / 5));
  const xLabelIndices = new Set(
    Array.from({ length: points.length }, (_, i) => i).filter(
      (i) => i % xLabelStep === 0 || i === points.length - 1,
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
          <Text style={s.tooltipSet}>{activePt.weight} lbs × {activePt.reps} reps</Text>
          <Text style={s.tooltipE1RM}>Est. 1RM: {activePt.e1rm} lbs</Text>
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
                  backgroundColor: accent,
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
                  backgroundColor: isAct ? "#fff" : accent,
                  borderColor: accent,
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
                {points[i].label}
              </Text>
            ) : null,
          )}
        </View>
      </View>
    </View>
  );
}

const STRENGTH_OVERRIDES_KEY = "strength_muscle_group_overrides";
const ALL_GROUPS: StrMuscleGroup[] = ["Chest", "Back", "Shoulders", "Arms", "Legs", "Core", "Other"];

export function StrengthProgressionSection({
  completedWorkouts,
  themeMode = "light",
}: {
  completedWorkouts: CompletedWorkoutRecord[];
  themeMode?: ThemeMode;
}) {
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;

  const [overrides, setOverrides] = useState<Record<string, StrMuscleGroup>>({});

  // Load saved overrides from AsyncStorage on mount.
  useEffect(() => {
    void AsyncStorage.getItem(STRENGTH_OVERRIDES_KEY).then((v) => {
      if (v) {
        try { setOverrides(JSON.parse(v)); } catch { /* ignore malformed */ }
      }
    });
  }, []);

  const { muscleGroups, exercisesByGroup, pointsBy } = useMemo(
    () => buildStrengthData(completedWorkouts, overrides),
    [completedWorkouts, overrides],
  );
  const [selGroup, setSelGroup] = useState<string | null>(null);
  const [selExercise, setSelExercise] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Auto-select first group once data loads.
  useEffect(() => {
    if (!selGroup && muscleGroups.length > 0) setSelGroup(muscleGroups[0]);
  }, [muscleGroups, selGroup]);

  useEffect(() => { setSelExercise(null); }, [selGroup]);
  useEffect(() => {
    if (selGroup && !selExercise) {
      setSelExercise(exercisesByGroup[selGroup]?.[0] ?? null);
    }
  }, [selGroup, selExercise, exercisesByGroup]);

  const saveOverride = (canonicalName: string, newGroup: StrMuscleGroup) => {
    const next = { ...overrides, [canonicalName]: newGroup };
    setOverrides(next);
    void AsyncStorage.setItem(STRENGTH_OVERRIDES_KEY, JSON.stringify(next));
    // If the exercise was selected and just moved away from this group, deselect it.
    if (canonicalName === selExercise && newGroup !== selGroup) {
      setSelExercise(null);
    }
  };

  const handleMoveExercise = (exerciseName: string) => {
    Alert.alert(
      "Move to muscle group",
      `Where should "${exerciseName}" be classified?`,
      [
        ...ALL_GROUPS.map((g) => ({
          text: g,
          onPress: () => saveOverride(exerciseName, g),
        })),
        { text: "Cancel", style: "cancel" as const },
      ],
    );
  };

  const pts = selExercise ? (pointsBy[selExercise] ?? []) : [];
  const groupExs = selGroup ? (exercisesByGroup[selGroup] ?? []) : [];
  const e1rms = pts.map((p) => p.e1rm);
  const lifetimeBest = e1rms.length ? Math.max(...e1rms) : 0;
  const currentBest = e1rms.length ? e1rms[e1rms.length - 1] : 0;
  const firstBest = e1rms.length ? e1rms[0] : 0;
  const pct = firstBest > 0 ? ((currentBest - firstBest) / firstBest) * 100 : 0;
  const accent = theme.colors.primary;
  const s = strStyles(theme, palette);

  if (muscleGroups.length === 0) {
    return (
      <View style={s.emptyCard}>
        <Text style={s.emptyTitle}>No strength data yet</Text>
        <Text style={s.emptyBody}>
          Log weighted exercises to see your strength progression here.
        </Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {/* Muscle group chips */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
        {muscleGroups.map((g) => (
          <Pressable key={g} onPress={() => setSelGroup(g)} style={[s.chip, g === selGroup && s.chipActive]}>
            <Text style={[s.chipText, g === selGroup && s.chipTextActive]}>{g}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {/* Exercise picker button */}
      {groupExs.length > 0 ? (
        <Pressable onPress={() => setPickerOpen(true)} style={s.exPickerBtn}>
          <Text style={s.exPickerText} numberOfLines={1}>{selExercise ?? "Select exercise"}</Text>
          <Ionicons color={theme.colors.textMuted} name="chevron-down" size={16} />
        </Pressable>
      ) : null}

      {/* Stats + chart */}
      {pts.length > 0 ? (
        <>
          <View style={s.statsRow}>
            <View style={s.statCard}>
              <Text style={s.statVal}>{Math.round(currentBest)}</Text>
              <Text style={s.statUnit}>lbs</Text>
              <Text style={s.statLbl}>CURRENT BEST</Text>
            </View>
            <View style={s.statCard}>
              <Text style={s.statVal}>{Math.round(lifetimeBest)}</Text>
              <Text style={s.statUnit}>lbs</Text>
              <Text style={s.statLbl}>LIFETIME BEST</Text>
            </View>
            <View style={s.statCard}>
              <Text style={[s.statVal, pct >= 0 ? s.statPos : s.statNeg]}>
                {pct >= 0 ? "+" : ""}{Math.round(pct)}%
              </Text>
              <Text style={s.statLbl}>IMPROVEMENT</Text>
            </View>
            <View style={s.statCard}>
              <Text style={s.statVal}>{pts.length}</Text>
              <Text style={s.statLbl}>SESSIONS</Text>
            </View>
          </View>

          <StrengthLineChart points={pts} themeMode={themeMode} />
        </>
      ) : selExercise ? (
        <View style={s.emptyCard}>
          <Text style={s.emptyBody}>No weighted sets logged for this exercise yet.</Text>
        </View>
      ) : null}

      {/* Exercise picker modal */}
      <Modal animationType="slide" transparent visible={pickerOpen} onRequestClose={() => setPickerOpen(false)}>
        <View style={s.modalOuter}>
          <Pressable style={s.modalBackdrop} onPress={() => setPickerOpen(false)} />
          <View style={s.modalSheet}>
            <View style={s.modalHandle} />
            <Text style={s.modalTitle}>{selGroup ?? "All"} exercises</Text>
            <Text style={s.modalSubtitle}>Tap an exercise to select. Tap ↔ to move it to a different muscle group.</Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {groupExs.map((ex) => {
                const isActive = ex === selExercise;
                const isOverridden = Boolean(overrides[ex]);
                return (
                  <View key={ex} style={s.modalRow}>
                    <Pressable
                      onPress={() => { setSelExercise(ex); setPickerOpen(false); }}
                      style={{ flex: 1 }}
                    >
                      <Text style={[s.modalRowText, isActive && s.modalRowTextActive]} numberOfLines={1}>
                        {ex}
                        {isOverridden ? " ✎" : ""}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleMoveExercise(ex)}
                      hitSlop={8}
                      style={s.moveBtn}
                      accessibilityLabel={`Move ${ex} to a different muscle group`}
                    >
                      <Ionicons color={isActive ? accent : theme.colors.textMuted} name="swap-horizontal" size={17} />
                    </Pressable>
                    {isActive ? <Ionicons color={accent} name="checkmark" size={18} /> : null}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function strStyles(theme: ReturnType<typeof getTheme>, palette: ChartsPalette) {
  const isDark = theme.mode === "dark";
  const accent = theme.colors.primary;
  return StyleSheet.create({
    chipRow: { gap: 8, paddingVertical: 2 },
    chip: {
      paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999,
      backgroundColor: isDark ? "#1A1614" : theme.colors.surface,
      borderWidth: 1, borderColor: theme.colors.borderSoft,
    },
    chipActive: { backgroundColor: accent, borderColor: accent },
    chipText: { fontSize: 13, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textSecondary },
    chipTextActive: { color: "#fff" },
    exPickerBtn: {
      flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      paddingHorizontal: 16, paddingVertical: 13, borderRadius: 16,
      backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.borderSoft,
      ...theme.shadows.softCard,
    },
    exPickerText: { flex: 1, fontSize: 15, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textPrimary, letterSpacing: -0.2 },
    statsRow: { flexDirection: "row", gap: 8 },
    statCard: {
      flex: 1, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 8,
      alignItems: "center", backgroundColor: theme.colors.surface,
      borderWidth: 1, borderColor: theme.colors.borderSoft, ...theme.shadows.softCard,
    },
    statVal: { fontSize: 22, lineHeight: 24, fontFamily: "Satoshi-Black", fontWeight: "900", color: theme.colors.textPrimary, textAlign: "center" },
    statUnit: { fontSize: 10, fontFamily: "Satoshi-Bold", color: theme.colors.textMuted, marginTop: 1 },
    statLbl: { marginTop: 4, fontSize: 8, fontFamily: "Satoshi-Bold", fontWeight: "800", letterSpacing: 0.6, color: theme.colors.textMuted, textAlign: "center" },
    statPos: { color: theme.colors.success },
    statNeg: { color: theme.colors.error },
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
      borderRadius: 18, padding: 20, backgroundColor: theme.colors.surface,
      borderWidth: 1, borderColor: theme.colors.borderSoft, alignItems: "center", gap: 6,
    },
    emptyTitle: { fontSize: 15, fontFamily: "Satoshi-Bold", fontWeight: "800", color: theme.colors.textPrimary },
    emptyBody: {
      fontSize: 13,
      lineHeight: 19,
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
    moveBtn: { paddingHorizontal: 10, paddingVertical: 4, marginRight: 4 },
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
  bodyWeightError,
  completedWorkouts,
  error,
  isLoading,
  isSubmittingWeightEntry,
  onAddWeightEntry,
  onRetry,
  profile,
  themeMode = "light",
  weightEntries,
}: ProgressChartsScreenProps) {
  const tabBarScrollPad = useTabBarScrollPadding();
  const [activeLift, setActiveLift] = useState<LiftKey>("bench");
  const [isAddWeightVisible, setIsAddWeightVisible] = useState(false);
  const theme = themeMode === "dark" ? DARK_THEME : LIGHT_THEME;
  const palette = themeMode === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  const styles = themeMode === "dark" ? DARK_STYLES : LIGHT_STYLES;

  const liftPoints = buildLiftPoints(completedWorkouts);
  const personalRecords = buildPersonalRecords(liftPoints);
  const activeLiftSeries = buildLiftChartSeries(liftPoints[activeLift]);
  const weeklyVolumeSeries = buildWeeklyVolumeSeries(completedWorkouts);
  const weeklyVolumeValues = weeklyVolumeSeries.values;
  const currentWeekVolume =
    weeklyVolumeValues.length > 0
      ? weeklyVolumeValues[weeklyVolumeValues.length - 1]
      : 0;
  const previousWeekVolume =
    weeklyVolumeValues.length > 1
      ? weeklyVolumeValues[weeklyVolumeValues.length - 2]
      : 0;
  const resolvedWeightHistory = buildWeightHistory(weightEntries, profile);
  const weightSeries = buildWeightChartSeries(resolvedWeightHistory);
  const weightChange = buildWeightChange(resolvedWeightHistory);
  const totalSets = completedWorkouts.reduce((count, workout) => {
    return count + getCompletedWorkoutSetCount(workout.exercises);
  }, 0);
  const consistencyStats = [
    { label: "DAY STREAK", value: `${buildDayStreak(completedWorkouts)}` },
    { label: "SESSIONS", value: `${completedWorkouts.length}` },
    { label: "TOTAL SETS", value: `${totalSets}` },
  ];

  return (
    <ChartsThemeContext.Provider value={{ palette, styles, theme }}>
      <>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: tabBarScrollPad },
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

          <View style={styles.section}>
            <SectionHeader title="Your Best PRs" />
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

          <View style={styles.section}>
            <SectionHeader title="Weekly Volume" />
            <WeeklyVolumeCard
              currentWeekVolume={currentWeekVolume}
              previousWeekVolume={previousWeekVolume}
              series={weeklyVolumeSeries}
            />
          </View>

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

          <View style={styles.section}>
            <SectionHeader title="Strength Progression" />
            <StrengthProgressionSection
              completedWorkouts={completedWorkouts}
              themeMode={themeMode}
            />
          </View>

          <View style={styles.section}>
            <SectionHeader title="Consistency" />
            <View style={styles.statRow}>
              {consistencyStats.map((stat) => (
                <StatCard key={stat.label} label={stat.label} value={stat.value} />
              ))}
            </View>
          </View>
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
