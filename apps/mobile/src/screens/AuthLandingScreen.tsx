import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  type StyleProp,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStatusBarInset, FitFoModal } from "../lib/appInsets";
import { Text, TextInput } from "../components/LocalizedText";
import { PRIVACY_URL, TERMS_URL } from "../lib/legal";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";

import { AppleSignInButton } from "../components/AppleSignInButton";
import { GoogleSignInButton } from "../components/GoogleSignInButton";
import { FindAccountPanel } from "../components/FindAccountPanel";
import { OnboardingAmbientGradient } from "../components/OnboardingAmbientGradient";
import { PhoneNumberField } from "../components/PhoneNumberField";
import { WelcomeCreatorsVideo } from "../components/WelcomeCreatorsVideo";
import {
  GOAL_OPTIONS,
  OnboardingGoalsPicker,
  goalOptionIdsFromGoals,
  goalsFromOptionIds,
} from "../components/OnboardingGoalsPicker";
import { isGoogleSignInAvailable } from "../lib/googleAuth";
import {
  checkUsernameAvailability,
  fetchAppCommunityStats,
  type AppTopStreakEntry,
} from "../lib/api";
import { isAppleSignInAvailable } from "../lib/appleAuth";
import { F } from "../lib/fonts";
import { useHardwareBackHandler } from "../hooks/useHardwareBackHandler";
import {
  isValidPhoneNumber,
  parseInitialPhone,
  phoneValidationMessage,
  toE164,
} from "../lib/phoneInput";
import {
  cmToInches,
  computeAgeFromBirthDate,
  feetInchesToTotalInches,
  formatBirthDateIso,
  formatMetricNumber,
  inchesToCm,
  kgToLbs,
  lbsToKg,
  totalInchesToFeetInches,
  type MeasurementUnitSystem,
} from "../lib/measurementUnits";
import {
  getStoredMeasurementUnit,
  storeMeasurementUnit,
} from "../lib/measurementUnitStorage";
import { getTheme, type ThemeMode } from "../theme";
import type {
  AuthMode,
  ExperienceLevel,
  OnboardingGoal,
  OnboardingSex,
  SaveOnboardingRequest,
  PhoneAuthInput,
} from "../types";
import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  normalizeEquipmentList,
  type EquipmentToken,
} from "../lib/equipment";
import {
  buildTrainingProfile,
  type OnboardingPersonalityAnswers,
} from "../lib/onboardingTrainingProfile";
import {
  BeforeAfterSlide,
  PERSONALITY_QUIZ_QUESTIONS,
  PersonalityQuizSlide,
  PlanBlueprintSlide,
  ProfileBuildingSlide,
  TrainingMethodSlide,
  TrainingProfileRevealSlide,
} from "./PersonalizedOnboardingSlides";
import { OnboardingReviewScreen } from "./OnboardingReviewScreen";

// WELCOME(0) → SIGNUP INTRO(1, login-without-account) → SEX(2) → DOB(3) → GOALS(4)
// → GOAL INSIGHT(5) → WEIGHT(6) → HEIGHT(7) → EXPERIENCE(8) → FREQUENCY(9)
// → PERSONALITY QUIZ(10-14) → BUILD(15) → PROFILE(16) → BEFORE/AFTER(17)
// → METHOD(18) → PLAN(19) → REVIEW STORIES(20) → HANDLE(21) → AUTH(22).
const SIGNUP_INTRO_SLIDE_INDEX = 1;
const FIRST_ONBOARDING_SLIDE_INDEX = 2;
const PROFILE_BUILD_SLIDE_INDEX = 15;
const PROFILE_REVEAL_SLIDE_INDEX = 16;
const BEFORE_AFTER_SLIDE_INDEX = 17;
const METHOD_SLIDE_INDEX = 18;
const PLAN_BLUEPRINT_SLIDE_INDEX = 19;
const REVIEW_STORIES_SLIDE_INDEX = 20;
const HANDLE_SLIDE_INDEX = 21;
const AUTH_SLIDE_INDEX = 22;
const ONBOARDING_STEP_COUNT = 15;
/** Equal breathing room above the step chrome and below the footer CTAs. */
const ONBOARDING_EDGE_PAD = 24;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;

/** Shared top/bottom padding for every onboarding step (safe-area aware). */
function getOnboardingStepEdgeStyle(insets: { top: number; bottom: number }) {
  return {
    paddingTop: ONBOARDING_EDGE_PAD + insets.top,
    paddingBottom: ONBOARDING_EDGE_PAD + insets.bottom,
  };
}

function normalizeUsernameInput(value: string): string {
  return value.replace(/^@+/, "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
}

type AuthCredentialMethod = "phone" | "email" | "username";
type EmailAuthStep = "signin" | "find" | "reset";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Async availability check is debounced to avoid hammering the API. */
const USERNAME_AVAILABILITY_DEBOUNCE_MS = 350;
const MIN_ONBOARDING_AGE = 1;
const MAX_ONBOARDING_AGE = 100;
const SUGGESTED_BIRTH_AGE = 22;
/** Shown on INSIGHT slide until `/app/community-stats` loads. */
const COMMUNITY_COUNT_FALLBACK = 15_000;
/** System monospace — drives the "terminal-sharp" eyebrows/labels. */
const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

function createAuthColors(mode: ThemeMode) {
  const theme = getTheme(mode);
  const isDark = mode === "dark";
  return {
    mode,
    isDark,
    accent: theme.colors.primary,
    accentBright: theme.colors.primaryBright,
    accentLight: theme.colors.primaryLight,
    accentSoft: isDark ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.12)",
    accentMedium: isDark ? "rgba(255, 111, 34, 0.20)" : "rgba(71, 88, 240, 0.18)",
    accentStrong: isDark ? "rgba(255, 111, 34, 0.34)" : "rgba(71, 88, 240, 0.28)",
    accentBorder: isDark ? "rgba(255, 111, 34, 0.34)" : "rgba(71, 88, 240, 0.28)",
    accentBorderStrong: isDark ? "rgba(255, 111, 34, 0.55)" : "rgba(71, 88, 240, 0.44)",
    background: theme.colors.background,
    welcomeBackground: isDark ? "#000000" : theme.colors.background,
    stepBackground: isDark ? "#000000" : theme.colors.background,
    authBackground: isDark ? "#000000" : theme.colors.background,
    surface: theme.colors.surface,
    surfaceMuted: theme.colors.surfaceMuted,
    surfaceStrong: theme.colors.surfaceStrong,
    darkSurface: isDark ? "#111111" : theme.colors.surface,
    border: theme.colors.borderSoft,
    borderStrong: theme.colors.border,
    text: theme.colors.textPrimary,
    textInverse: "#FFFFFF",
    textSecondary: theme.colors.textSecondary,
    textMuted: theme.colors.textMuted,
    textFaint: isDark ? "rgba(255, 255, 255, 0.25)" : "rgba(22, 40, 103, 0.42)",
    onAccent: isDark ? "#150803" : "#FFFFFF",
    onAccentDark: "#150803",
    buttonText: isDark ? "#080808" : "#FFFFFF",
    inputPlaceholder: theme.colors.textMuted,
    error: theme.colors.error,
    errorSoft: theme.colors.errorSoft,
    success: theme.colors.success,
    noticeSoft: isDark ? "rgba(255, 111, 34, 0.12)" : "rgba(71, 88, 240, 0.10)",
    track: theme.colors.track,
    switchThumb: theme.colors.surfaceStrong,
  };
}

type AuthColors = ReturnType<typeof createAuthColors>;

function createAuthTheme(mode: ThemeMode) {
  const colors = createAuthColors(mode);
  return {
    colors,
    styles: createAuthStyles(colors),
  };
}

type AuthThemeValue = ReturnType<typeof createAuthTheme>;

const AuthThemeContext = createContext<AuthThemeValue>(createAuthTheme("dark"));

function useAuthTheme() {
  return useContext(AuthThemeContext);
}

interface AuthLandingScreenProps {
  activeIndex: number;
  authMode: Exclude<AuthMode, "otp">;
  error?: string | null;
  initialFullName?: string;
  initialOnboardingPayload?: SaveOnboardingRequest | null;
  initialPhoneNumber?: string;
  initialProposedUsername?: string | null;
  initialUsernameAvailable?: boolean;
  isAppleSubmitting?: boolean;
  isGoogleSubmitting?: boolean;
  isEmailSubmitting?: boolean;
  isUsernameSubmitting?: boolean;
  isSubmitting?: boolean;
  notice?: string | null;
  onAppleSignIn: () => void;
  onGoogleSignIn?: () => void;
  onChangeIndex: (index: number) => void;
  onCompleteReview?: () => void;
  onCreateAccount: (fullName: string, phone: PhoneAuthInput) => void;
  onLogin: (phone: PhoneAuthInput) => void;
  onEmailSignup?: (fullName: string, email: string, password: string) => void;
  onEmailLogin?: (email: string, password: string) => void;
  onEmailLoginWithCode?: (email: string) => void;
  onRequestPasswordReset?: (email: string) => void;
  onResetPassword?: (token: string, password: string) => void;
  passwordResetToken?: string | null;
  onClearPasswordResetToken?: () => void;
  isPasswordResetSubmitting?: boolean;
  onUsernameSignup?: (fullName: string, username: string, password: string) => void;
  onUsernameLogin?: (username: string, password: string) => void;
  onOnboardingPayloadChange?: (payload: SaveOnboardingRequest | null) => void;
  /**
   * Username chosen during the onboarding carousel. Forwarded to the app
   * shell so it can claim the handle via `PUT /auth/username` immediately
   * after onboarding is saved post-signup. The mandatory `UsernameScreen`
   * still serves as a fallback if the claim races with another user.
   */
  onProposedUsernameChange?: (username: string | null) => void;
  /** Coaches sign in through their own flow, separate from athlete onboarding. */
  onSelectCoach?: () => void;
  onSelectCoachingCode?: () => void;
  onSelectMode: (mode: Exclude<AuthMode, "otp">) => void;
  /** Enter athlete onboarding as a new signup (not returning login). */
  onBeginSignupOnboarding?: () => void;
  onSignupOnboardingFromLoginChange?: (active: boolean) => void;
  onThemeModeChange?: (mode: ThemeMode) => void;
  signupOnboardingFromLogin?: boolean;
  /**
   * Notifies the app shell when the athlete toggles between metric/imperial
   * during onboarding so workout-flow components stay in sync without waiting
   * for the next AsyncStorage round-trip.
   */
  onUnitSystemChange?: (system: MeasurementUnitSystem) => void;
  themeMode?: ThemeMode;
}

const goals: Array<{
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: OnboardingGoal;
}> = [
  { icon: "barbell-outline", label: "Build strength", value: "get_stronger" },
  { icon: "body-outline", label: "Gain muscle", value: "build_muscle" },
  { icon: "flame-outline", label: "Lose body fat", value: "lose_fat" },
  { icon: "walk-outline", label: "Improve cardio", value: "improve_cardio" },
  { icon: "trophy-outline", label: "Hybrid athlete", value: "athletic_performance" },
  { icon: "checkmark-circle-outline", label: "Stay consistent", value: "stay_active" },
];

const sexOptions: Array<{
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  label: string;
  sub: string;
  value: OnboardingSex;
}> = [
  { icon: "gender-male", label: "Male", sub: "He / him", value: "male" },
  { icon: "gender-female", label: "Female", sub: "She / her", value: "female" },
];

const experienceOptions: Array<{
  label: string;
  meter: number;
  sub: string;
  value: ExperienceLevel;
}> = [
  { label: "Beginner", meter: 1, sub: "Building fundamentals", value: "beginner" },
  { label: "Intermediate", meter: 2, sub: "Training consistently", value: "intermediate" },
  { label: "Advanced", meter: 3, sub: "Experienced lifter", value: "advanced" },
];

const dayOptions = [3, 4, 5, 6, 7] as const;

function daysPerWeekSub(days: number): string {
  if (days <= 3) return "A few focused sessions a week.";
  if (days === 4) return "A balanced weekly split.";
  if (days === 5) return "Serious, steady volume.";
  if (days === 6) return "Six days on, one full rest day.";
  return "Every day. Maximum commitment.";
}

const goalHelpCopy: Record<OnboardingGoal, { phrase: string; bullets: string[] }> = {
  get_stronger: {
    phrase: "building real strength",
    bullets: [
      "Progressive overload, programmed for you",
      "Track every rep, set, and PR",
      "Volume that scales as you adapt",
    ],
  },
  build_muscle: {
    phrase: "gaining muscle",
    bullets: [
      "Hypertrophy-focused training blocks",
      "Recovery and volume in one place",
      "Check-ins when your coach needs to adjust",
    ],
  },
  lose_fat: {
    phrase: "losing body fat",
    bullets: [
      "Training that keeps muscle on",
      "Consistency streaks that stick",
      "Progress you can actually see",
    ],
  },
  improve_cardio: {
    phrase: "improving cardio",
    bullets: [
      "Conditioning woven into your split",
      "Heart-rate friendly progressions",
      "Hybrid sessions without guesswork",
    ],
  },
  athletic_performance: {
    phrase: "hybrid athletic performance",
    bullets: [
      "Strength + engine in one program",
      "Sport-ready weekly structure",
      "Peaks planned, not guessed",
    ],
  },
  stay_active: {
    phrase: "staying consistent",
    bullets: [
      "Simple weekly rhythm you can keep",
      "Reminders that respect your schedule",
      "Small wins that compound",
    ],
  },
};

function getBirthDatePartsFromPayload(payload?: SaveOnboardingRequest | null) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(payload?.birth_date ?? "");
  if (!match) {
    return { day: "", month: "", year: "" };
  }
  return {
    day: String(Number.parseInt(match[3], 10)),
    month: String(Number.parseInt(match[2], 10)),
    year: match[1],
  };
}

function getInitialHeightParts(payload?: SaveOnboardingRequest | null) {
  if (!payload?.height_inches) {
    return { cm: "", feet: "", inches: "" };
  }
  const totalInches = Math.round(payload.height_inches);
  const { feet, inches } = totalInchesToFeetInches(totalInches);
  return {
    cm: formatMetricNumber(inchesToCm(totalInches), 0),
    feet: String(feet),
    inches: String(inches),
  };
}

function getInitialWeightParts(payload?: SaveOnboardingRequest | null) {
  if (!payload?.weight_lbs) {
    return { kg: "", lbs: "" };
  }
  return {
    kg: formatMetricNumber(lbsToKg(payload.weight_lbs), 1),
    lbs: formatMetricNumber(payload.weight_lbs, 1),
  };
}


export function AuthLandingScreen({
  activeIndex,
  authMode,
  error,
  initialFullName,
  initialOnboardingPayload,
  initialPhoneNumber,
  initialProposedUsername,
  initialUsernameAvailable = false,
  isAppleSubmitting = false,
  isGoogleSubmitting = false,
  isEmailSubmitting = false,
  isUsernameSubmitting = false,
  isSubmitting = false,
  notice,
  onAppleSignIn,
  onGoogleSignIn,
  onChangeIndex,
  onCompleteReview,
  onCreateAccount,
  onLogin,
  onEmailSignup,
  onEmailLogin,
  onEmailLoginWithCode,
  onRequestPasswordReset,
  onResetPassword,
  passwordResetToken = null,
  onClearPasswordResetToken,
  isPasswordResetSubmitting = false,
  onUsernameSignup,
  onUsernameLogin,
  onOnboardingPayloadChange,
  onProposedUsernameChange,
  onSelectCoach,
  onSelectCoachingCode,
  onSelectMode,
  onBeginSignupOnboarding,
  onSignupOnboardingFromLoginChange,
  onThemeModeChange,
  onUnitSystemChange,
  signupOnboardingFromLogin = false,
  themeMode = "dark",
}: AuthLandingScreenProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const statusBarInset = useStatusBarInset();
  const compactWelcome = height < 780;
  const authTheme = useMemo(() => createAuthTheme(themeMode), [themeMode]);
  const { colors, styles } = authTheme;
  const scrollRef = useRef<ScrollView>(null);
  const authScrollRef = useRef<ScrollView>(null);
  const previousIndexRef = useRef(activeIndex);
  const themePromptCompletedRef = useRef(false);
  const isReviewMode = Boolean(onCompleteReview);
  const initialBirthDateParts = getBirthDatePartsFromPayload(
    initialOnboardingPayload,
  );
  const initialHeightParts = getInitialHeightParts(initialOnboardingPayload);
  const initialWeightParts = getInitialWeightParts(initialOnboardingPayload);
  const initialCleanProposedUsername = (
    initialProposedUsername ?? ""
  ).trim().toLowerCase();
  const initialCleanProposedUsernameRef = useRef(initialCleanProposedUsername);
  const isReviewAuthSlide = isReviewMode && activeIndex === AUTH_SLIDE_INDEX;
  const initialPhone = parseInitialPhone(initialPhoneNumber);
  const [fullName, setFullName] = useState(initialFullName ?? "");
  const [phoneCountryCode, setPhoneCountryCode] = useState(initialPhone.countryCode);
  const [phoneNumber, setPhoneNumber] = useState(initialPhone.localNumber);
  /** Implied by submitting a phone number — copy lives in Privacy/Terms. */
  const smsMarketingConsent = true;
  const [credentialMethod, setCredentialMethod] = useState<AuthCredentialMethod>(() =>
    onEmailLogin || onEmailSignup ? "email" : "phone",
  );
  const [emailAuthStep, setEmailAuthStep] = useState<EmailAuthStep>("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState("");
  const [isAppleAvailable, setIsAppleAvailable] = useState(false);
  const suggestedBirthYear = String(new Date().getFullYear() - SUGGESTED_BIRTH_AGE);
  const [birthMonth, setBirthMonth] = useState(initialBirthDateParts.month);
  const [birthDay, setBirthDay] = useState(initialBirthDateParts.day);
  const [birthYear, setBirthYear] = useState(initialBirthDateParts.year);
  const [sex, setSex] = useState<OnboardingSex | null>(
    initialOnboardingPayload?.sex ?? null,
  );
  const [selectedGoalOptionIds, setSelectedGoalOptionIds] = useState<string[]>(
    () => goalOptionIdsFromGoals(initialOnboardingPayload?.goals ?? []),
  );
  const selectedGoals = useMemo(
    () => goalsFromOptionIds(selectedGoalOptionIds),
    [selectedGoalOptionIds],
  );
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(
    initialOnboardingPayload?.experience_level ?? "intermediate",
  );
  const [daysPerWeek, setDaysPerWeek] = useState<number>(
    initialOnboardingPayload?.days_per_week ?? 4,
  );
  const [personalityAnswers, setPersonalityAnswers] =
    useState<OnboardingPersonalityAnswers>({
      energyWindow: null,
      friction: null,
      motivation: null,
      setback: null,
      minimumCommitment: null,
    });
  const selectedEquipment = useMemo<EquipmentToken[]>(() => {
    const normalized = normalizeEquipmentList(
      initialOnboardingPayload?.available_equipment,
    );
    return normalized.length > 0 ? normalized : [...DEFAULT_AVAILABLE_EQUIPMENT];
  }, [initialOnboardingPayload?.available_equipment]);
  const [weightLbs, setWeightLbs] = useState(initialWeightParts.lbs);
  const [weightKg, setWeightKg] = useState(initialWeightParts.kg);
  const [heightFeet, setHeightFeet] = useState(initialHeightParts.feet);
  const [heightInches, setHeightInches] = useState(initialHeightParts.inches);
  // Metric height is captured in centimeters per onboarding (user-facing label
  // "cm"). We translate to inches for the API which always stores
  // `height_inches`.
  const [heightCm, setHeightCm] = useState(initialHeightParts.cm);
  const [unitSystem, setUnitSystem] = useState<MeasurementUnitSystem>("imperial");
  const [proposedUsername, setProposedUsername] = useState(
    initialProposedUsername ?? "",
  );
  // Tracks the live availability state for the username step. `null` while
  // idle or invalid, `"checking"` mid-debounce, otherwise the resolved boolean.
  const [usernameAvailability, setUsernameAvailability] = useState<
    "checking" | "available" | "taken" | "error" | null
  >(
    initialUsernameAvailable &&
      USERNAME_RE.test(initialCleanProposedUsername)
      ? "available"
      : null,
  );
  const [isThemeModalVisible, setIsThemeModalVisible] = useState(false);
  const [authValidationError, setAuthValidationError] = useState<string | null>(null);
  const [findAccountSignInChosen, setFindAccountSignInChosen] = useState(false);
  const [communityUserCount, setCommunityUserCount] = useState(
    COMMUNITY_COUNT_FALLBACK,
  );
  const [topStreaks, setTopStreaks] = useState<AppTopStreakEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchAppCommunityStats()
      .then((stats) => {
        if (cancelled) return;
        if (stats.total_users > 0) {
          setCommunityUserCount(stats.total_users);
        }
        if (Array.isArray(stats.top_streaks) && stats.top_streaks.length > 0) {
          setTopStreaks(stats.top_streaks.slice(0, 3));
        }
      })
      .catch(() => {
        // Keep fallback when offline or API unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setAuthValidationError(null);
  }, [authEmail, authUsername, authPassword, credentialMethod, authMode]);

  useEffect(() => { setFullName(initialFullName ?? ""); }, [initialFullName]);
  useEffect(() => {
    const parsed = parseInitialPhone(initialPhoneNumber);
    setPhoneCountryCode(parsed.countryCode);
    setPhoneNumber(parsed.localNumber);
  }, [initialPhoneNumber]);

  const formattedPhone = useMemo(() => {
    if (!phoneNumber.trim()) {
      return initialPhoneNumber?.trim() || "";
    }
    return toE164(phoneNumber, phoneCountryCode);
  }, [initialPhoneNumber, phoneCountryCode, phoneNumber]);

  const phoneAuthInput = useMemo((): PhoneAuthInput | null => {
    if (!phoneNumber.trim()) {
      return null;
    }
    return {
      phone: formattedPhone,
      country_code: phoneCountryCode,
    };
  }, [formattedPhone, phoneCountryCode, phoneNumber]);
  useEffect(() => {
    if (initialProposedUsername === undefined) {
      return;
    }
    setProposedUsername(initialProposedUsername ?? "");
  }, [initialProposedUsername]);

  useEffect(() => {
    let alive = true;
    isAppleSignInAvailable().then((value) => {
      if (alive) {
        setIsAppleAvailable(value);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void getStoredMeasurementUnit().then((storedUnits) => {
      if (!alive) {
        return;
      }
      if (storedUnits) {
        setUnitSystem(storedUnits);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!width) {
      return;
    }
    const from = previousIndexRef.current;
    const to = activeIndex;
    previousIndexRef.current = to;
    // Welcome ↔ auth (Log in / back) must jump instantly. Animated scroll across
    // the full deck is unreliable with scrollEnabled={false} and can leave the
    // pager stuck on the login slide after activeIndex already moved to 0.
    const jumpDistance = Math.abs(from - to);
    const animated = jumpDistance <= 1;
    const id = setTimeout(() => {
      scrollRef.current?.scrollTo({ x: to * width, animated });
    }, 0);
    return () => clearTimeout(id);
  }, [activeIndex, width]);

  const parsedBirthMonth = Number.parseInt(birthMonth, 10);
  const parsedBirthDay = Number.parseInt(birthDay, 10);
  const parsedBirthYear = Number.parseInt(birthYear, 10);
  const computedAge = computeAgeFromBirthDate(
    parsedBirthYear,
    parsedBirthMonth,
    parsedBirthDay,
  );
  const hasValidBirthDate =
    computedAge != null &&
    computedAge >= MIN_ONBOARDING_AGE &&
    computedAge <= MAX_ONBOARDING_AGE;
  const birthDateIso = hasValidBirthDate
    ? formatBirthDateIso(parsedBirthYear, parsedBirthMonth, parsedBirthDay)
    : null;

  const parsedHeightFeet = Number.parseInt(heightFeet, 10);
  const parsedHeightInches = Number.parseInt(heightInches, 10);
  const parsedHeightCm = Number.parseFloat(heightCm);
  const parsedWeightLbs = Number.parseFloat(weightLbs);
  const parsedWeightKg = Number.parseFloat(weightKg);
  const imperialHeightInches = feetInchesToTotalInches(
    Number.isFinite(parsedHeightFeet) ? parsedHeightFeet : 0,
    Number.isFinite(parsedHeightInches) ? parsedHeightInches : 0,
  );
  const metricHeightInches = Number.isFinite(parsedHeightCm)
    ? cmToInches(parsedHeightCm)
    : 0;
  const rawHeightInches =
    unitSystem === "metric" ? metricHeightInches : imperialHeightInches;
  const totalHeightInches = Number.isFinite(rawHeightInches)
    ? Math.round(rawHeightInches)
    : 0;
  const numericWeight =
    unitSystem === "metric" ? kgToLbs(parsedWeightKg) : parsedWeightLbs;
  const hasValidHeight =
    Number.isFinite(totalHeightInches) &&
    totalHeightInches >= 36 &&
    totalHeightInches <= 96;
  const hasValidWeight = Number.isFinite(numericWeight) && numericWeight > 0;

  // Username has both a synchronous format check and an async server check.
  // If the availability check is unreachable, let sign-up do the final claim.
  const cleanProposedUsername = proposedUsername.trim().toLowerCase();
  const isUsernameFormatValid = USERNAME_RE.test(cleanProposedUsername);
  const canContinueFromUsername =
    isUsernameFormatValid &&
    (usernameAvailability === "available" || usernameAvailability === "error");

  useEffect(() => {
    if (!cleanProposedUsername) {
      return;
    }
    setAuthUsername(cleanProposedUsername);
  }, [cleanProposedUsername]);

  useEffect(() => {
    if (!isUsernameFormatValid) {
      setUsernameAvailability(null);
      onProposedUsernameChange?.(null);
      return;
    }
    if (
      initialUsernameAvailable &&
      cleanProposedUsername === initialCleanProposedUsernameRef.current
    ) {
      setUsernameAvailability("available");
      onProposedUsernameChange?.(cleanProposedUsername);
      return;
    }
    setUsernameAvailability("checking");
    onProposedUsernameChange?.(cleanProposedUsername);
    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const response = await checkUsernameAvailability(cleanProposedUsername);
        if (cancelled) {
          return;
        }
        setUsernameAvailability(response.available ? "available" : "taken");
      } catch {
        if (!cancelled) {
          // Treat network failures as "let the user proceed" — the server
          // unique index will block a duplicate at claim time and the
          // mandatory `UsernameScreen` will surface the error.
          setUsernameAvailability("error");
        }
      }
    }, USERNAME_AVAILABILITY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [
    cleanProposedUsername,
    initialUsernameAvailable,
    isUsernameFormatValid,
    onProposedUsernameChange,
  ]);

  const onboardingPayload = useMemo<SaveOnboardingRequest | null>(() => {
    if (
      !sex ||
      selectedGoals.length === 0 ||
      !hasValidWeight ||
      !hasValidHeight ||
      !hasValidBirthDate ||
      !birthDateIso ||
      computedAge == null ||
      // Block the signup slide if the user hasn't picked a username yet (or
      // their pick is unavailable / mid-check) so we never end up with an
      // onboarded account that has a null username.
      !canContinueFromUsername
    ) {
      return null;
    }

    return {
      age: computedAge,
      birth_date: birthDateIso,
      days_per_week: daysPerWeek,
      experience_level: experienceLevel,
      goals: selectedGoals,
      available_equipment: selectedEquipment,
      height_inches: totalHeightInches,
      measurement_unit: unitSystem,
      sex,
      training_split: "ppl",
      custom_split_notes: null,
      weight_lbs: numericWeight,
    };
  }, [
    birthDateIso,
    canContinueFromUsername,
    computedAge,
    daysPerWeek,
    experienceLevel,
    hasValidBirthDate,
    hasValidHeight,
    hasValidWeight,
    numericWeight,
    selectedGoals,
    selectedEquipment,
    sex,
    totalHeightInches,
    unitSystem,
  ]);

  useEffect(() => {
    onOnboardingPayloadChange?.(onboardingPayload);
  }, [onOnboardingPayloadChange, onboardingPayload]);

  const isPasswordSubmitting = isEmailSubmitting || isUsernameSubmitting;
  const cleanAuthUsername = normalizeUsernameInput(authUsername);
  const showEmailFind = credentialMethod === "email" && emailAuthStep === "find";
  const showEmailReset = credentialMethod === "email" && emailAuthStep === "reset";
  const hideStandardAuthChrome =
    !(isReviewMode && !isReviewAuthSlide) && (showEmailFind || showEmailReset);

  const openFindAccount = useCallback(() => {
    setFindAccountSignInChosen(false);
    setCredentialMethod("email");
    setEmailAuthStep("find");
    setAuthPassword("");
    setResetPassword("");
    setResetPasswordConfirm("");
    onClearPasswordResetToken?.();
  }, [onClearPasswordResetToken]);

  const handleFindAccountSignInChoice = useCallback(() => {
    setFindAccountSignInChosen(true);
    setEmailAuthStep("signin");
    onClearPasswordResetToken?.();
  }, [onClearPasswordResetToken]);

  const handleReceiveEmailCode = useCallback(() => {
    const email = authEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      return;
    }
    onEmailLoginWithCode?.(email);
  }, [authEmail, onEmailLoginWithCode]);

  const canReceiveEmailCode =
    authMode === "login" &&
    Boolean(onEmailLoginWithCode) &&
    EMAIL_RE.test(authEmail.trim().toLowerCase()) &&
    !isEmailSubmitting;

  useEffect(() => {
    if (!passwordResetToken) {
      return;
    }
    setCredentialMethod("email");
    setEmailAuthStep("reset");
    setAuthPassword("");
    onChangeIndex(AUTH_SLIDE_INDEX);
  }, [onChangeIndex, passwordResetToken]);

  const relaxedLoginSubmit =
    findAccountSignInChosen &&
    authMode === "login" &&
    !showEmailFind &&
    !showEmailReset;

  const canSubmit = isReviewMode && !isReviewAuthSlide
    ? !isSubmitting
    : relaxedLoginSubmit
      ? !isSubmitting && !isPasswordSubmitting
      : showEmailFind
      ? false
      : showEmailReset
        ? Boolean(
            passwordResetToken &&
              resetPassword.length >= 8 &&
              resetPassword === resetPasswordConfirm,
          ) && !isPasswordResetSubmitting
        : credentialMethod === "email"
      ? authMode === "signup"
        ? Boolean(
            fullName.trim() &&
              EMAIL_RE.test(authEmail.trim().toLowerCase()) &&
              authPassword.length >= 8,
          ) &&
          !isSubmitting &&
          !isPasswordSubmitting
        : Boolean(
            EMAIL_RE.test(authEmail.trim().toLowerCase()) &&
              authPassword.length > 0,
          ) &&
          !isSubmitting &&
          !isPasswordSubmitting
      : credentialMethod === "username"
        ? authMode === "signup"
          ? Boolean(
              fullName.trim() &&
                USERNAME_RE.test(cleanAuthUsername) &&
                authPassword.length >= 8,
            ) &&
            !isSubmitting &&
            !isPasswordSubmitting
          : Boolean(cleanAuthUsername.length >= 3 && authPassword.length > 0) &&
            !isSubmitting &&
            !isPasswordSubmitting
      : authMode === "signup"
        ? Boolean(
            fullName.trim() &&
              phoneNumber.trim() &&
              isValidPhoneNumber(phoneNumber, phoneCountryCode) &&
              smsMarketingConsent,
          ) && !isSubmitting
        : Boolean(
            phoneNumber.trim() &&
              isValidPhoneNumber(phoneNumber, phoneCountryCode),
          ) && !isSubmitting;

  const handleMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!width) {
      return;
    }
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    if (next !== activeIndex) {
      // Dismiss any keyboard left over from the previous slide's TextInput
      // (e.g. step 5 number-pad, step 9 phone-pad). Without this, iOS keeps
      // the keyboard up over slides that don't have focused inputs.
      Keyboard.dismiss();
      onChangeIndex(next);
    }
  };

  const goTo = (index: number) => {
    const clamped = Math.max(0, Math.min(index, AUTH_SLIDE_INDEX));
    if (clamped !== activeIndex) {
      Keyboard.dismiss();
    }
    onChangeIndex(clamped);
  };
  const next = () => {
    if (onCompleteReview && activeIndex >= AUTH_SLIDE_INDEX - 1) {
      Keyboard.dismiss();
      onCompleteReview();
      return;
    }
    if (activeIndex === AUTH_SLIDE_INDEX - 1) {
      Keyboard.dismiss();
      onSelectMode("signup");
      return;
    }
    if (
      activeIndex === 3 &&
      onThemeModeChange &&
      !isReviewMode &&
      !themePromptCompletedRef.current
    ) {
      Keyboard.dismiss();
      setIsThemeModalVisible(true);
      return;
    }
    goTo(activeIndex + 1);
  };
  const nextRef = useRef(next);
  nextRef.current = next;
  const isThemeModalVisibleRef = useRef(isThemeModalVisible);
  isThemeModalVisibleRef.current = isThemeModalVisible;
  const onboardingSlideIndexRef = useRef(activeIndex);
  const onboardingAnswerSnapshotRef = useRef("");
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const getOnboardingSlideSnapshot = (slideIndex: number): string => {
    switch (slideIndex) {
      case 2:
        return sex ?? "";
      case 3:
        return birthDateIso ?? "";
      case 4:
        return [...selectedGoals].sort().join(",");
      case 6:
        return unitSystem === "metric" ? weightKg : weightLbs;
      case 7:
        return unitSystem === "metric"
          ? heightCm
          : `${heightFeet}-${heightInches}`;
      case 8:
        return experienceLevel;
      case 9:
        return String(daysPerWeek);
      case 10:
        return personalityAnswers.energyWindow ?? "";
      case 11:
        return personalityAnswers.friction ?? "";
      case 12:
        return personalityAnswers.motivation ?? "";
      case 13:
        return personalityAnswers.setback ?? "";
      case 14:
        return personalityAnswers.minimumCommitment ?? "";
      case HANDLE_SLIDE_INDEX:
        return `${cleanProposedUsername}|${usernameAvailability ?? ""}`;
      default:
        return "";
    }
  };

  const isOnboardingSlideComplete = (slideIndex: number): boolean => {
    switch (slideIndex) {
      case 2:
        return Boolean(sex);
      case 3:
        return hasValidBirthDate;
      case 4:
        return selectedGoals.length > 0;
      case 6:
        return hasValidWeight;
      case 7:
        return hasValidHeight;
      case 8:
      case 9:
        return true;
      case 10:
        return Boolean(personalityAnswers.energyWindow);
      case 11:
        return Boolean(personalityAnswers.friction);
      case 12:
        return Boolean(personalityAnswers.motivation);
      case 13:
        return Boolean(personalityAnswers.setback);
      case 14:
        return Boolean(personalityAnswers.minimumCommitment);
      case HANDLE_SLIDE_INDEX:
        return canContinueFromUsername;
      default:
        return false;
    }
  };

  const onboardingAutoAdvanceDelayMs = (slideIndex: number): number => {
    if (
      slideIndex === 3 ||
      slideIndex === 6 ||
      slideIndex === 7 ||
      slideIndex === HANDLE_SLIDE_INDEX
    ) {
      return 500;
    }
    return 350;
  };

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }

    if (activeIndex < FIRST_ONBOARDING_SLIDE_INDEX || activeIndex >= AUTH_SLIDE_INDEX) {
      onboardingSlideIndexRef.current = activeIndex;
      onboardingAnswerSnapshotRef.current = getOnboardingSlideSnapshot(activeIndex);
      return;
    }

    if (isThemeModalVisible) {
      return;
    }

    const snapshot = getOnboardingSlideSnapshot(activeIndex);
    const slideChanged = onboardingSlideIndexRef.current !== activeIndex;

    if (slideChanged) {
      onboardingSlideIndexRef.current = activeIndex;
      onboardingAnswerSnapshotRef.current = snapshot;
      return;
    }

    // Milestones, multi-select, measurements, frequency, and handle wait for Continue.
    if (
      activeIndex === 3 ||
      activeIndex === 4 ||
      activeIndex === 5 ||
      activeIndex === 6 ||
      activeIndex === 7 ||
      activeIndex === 9 ||
      activeIndex === PROFILE_BUILD_SLIDE_INDEX ||
      activeIndex === PROFILE_REVEAL_SLIDE_INDEX ||
      activeIndex === BEFORE_AFTER_SLIDE_INDEX ||
      activeIndex === METHOD_SLIDE_INDEX ||
      activeIndex === PLAN_BLUEPRINT_SLIDE_INDEX ||
      activeIndex === REVIEW_STORIES_SLIDE_INDEX ||
      activeIndex === HANDLE_SLIDE_INDEX
    ) {
      return;
    }

    if (snapshot === onboardingAnswerSnapshotRef.current) {
      return;
    }

    onboardingAnswerSnapshotRef.current = snapshot;

    if (!isOnboardingSlideComplete(activeIndex)) {
      return;
    }

    const slideAtSchedule = activeIndex;
    const delayMs = onboardingAutoAdvanceDelayMs(activeIndex);
    autoAdvanceTimerRef.current = setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      if (
        onboardingSlideIndexRef.current === slideAtSchedule &&
        !isThemeModalVisibleRef.current
      ) {
        nextRef.current();
      }
    }, delayMs);

    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
  }, [
    activeIndex,
    birthDateIso,
    canContinueFromUsername,
    cleanProposedUsername,
    daysPerWeek,
    experienceLevel,
    hasValidBirthDate,
    hasValidHeight,
    hasValidWeight,
    heightCm,
    heightFeet,
    heightInches,
    isThemeModalVisible,
    personalityAnswers,
    selectedGoals,
    sex,
    unitSystem,
    usernameAvailability,
    weightKg,
    weightLbs,
  ]);
  const back = () => {
    if (activeIndex === SIGNUP_INTRO_SLIDE_INDEX && signupOnboardingFromLogin) {
      onSignupOnboardingFromLoginChange?.(false);
      goTo(AUTH_SLIDE_INDEX);
      onSelectMode("login");
      return;
    }
    if (activeIndex === FIRST_ONBOARDING_SLIDE_INDEX) {
      goTo(signupOnboardingFromLogin ? SIGNUP_INTRO_SLIDE_INDEX : 0);
      return;
    }
    goTo(activeIndex - 1);
  };

  const handleAuthBack = () => {
    if (showEmailFind || showEmailReset) {
      setFindAccountSignInChosen(false);
      setEmailAuthStep("signin");
      setResetPassword("");
      setResetPasswordConfirm("");
      onClearPasswordResetToken?.();
      return;
    }

    if (isReviewMode) {
      goTo(AUTH_SLIDE_INDEX - 1);
      return;
    }

    if (authMode === "login") {
      onSignupOnboardingFromLoginChange?.(false);
      setEmailAuthStep("signin");
      goTo(0);
      return;
    }

    if (cleanProposedUsername || onboardingPayload) {
      goTo(AUTH_SLIDE_INDEX - 1);
      return;
    }

    setEmailAuthStep("signin");
    goTo(0);
  };

  useHardwareBackHandler(() => {
    if (activeIndex === AUTH_SLIDE_INDEX) {
      handleAuthBack();
      return true;
    }
    if (activeIndex <= 0) {
      return false;
    }
    back();
    return true;
  });

  const handleGetStarted = () => {
    onBeginSignupOnboarding?.();
    onSignupOnboardingFromLoginChange?.(false);
    goTo(FIRST_ONBOARDING_SLIDE_INDEX);
  };

  const handleSignupIntroContinue = () => {
    onBeginSignupOnboarding?.();
    goTo(FIRST_ONBOARDING_SLIDE_INDEX);
  };

  const handleThemeModalContinue = () => {
    themePromptCompletedRef.current = true;
    setIsThemeModalVisible(false);
    goTo(activeIndex + 1);
  };

  const handleUnitSystemChange = (nextSystem: MeasurementUnitSystem) => {
    if (nextSystem === unitSystem) {
      return;
    }

    if (nextSystem === "metric") {
      const lbs = Number.parseFloat(weightLbs);
      const feet = Number.parseInt(heightFeet, 10) || 0;
      const inches = Number.parseInt(heightInches, 10) || 0;
      const totalInches = feetInchesToTotalInches(feet, inches);
      if (Number.isFinite(lbs) && lbs > 0) {
        setWeightKg(formatMetricNumber(lbsToKg(lbs)));
      }
      if (totalInches > 0) {
        setHeightCm(formatMetricNumber(inchesToCm(totalInches), 0));
      }
    } else {
      const kg = Number.parseFloat(weightKg);
      const cm = Number.parseFloat(heightCm);
      if (Number.isFinite(kg) && kg > 0) {
        setWeightLbs(formatMetricNumber(kgToLbs(kg), 1));
      }
      if (Number.isFinite(cm) && cm > 0) {
        const { feet, inches } = totalInchesToFeetInches(cmToInches(cm));
        setHeightFeet(String(feet));
        setHeightInches(String(inches));
      }
    }

    setUnitSystem(nextSystem);
    void storeMeasurementUnit(nextSystem);
    onUnitSystemChange?.(nextSystem);
  };

  const handleSubmit = () => {
    if (onCompleteReview && !isReviewAuthSlide) {
      onCompleteReview();
      return;
    }
    if (!canSubmit) {
      if (
        authMode === "login" &&
        !showEmailFind &&
        !showEmailReset &&
        (credentialMethod === "email" || credentialMethod === "username") &&
        !isSubmitting &&
        !isPasswordSubmitting &&
        !isPasswordResetSubmitting
      ) {
        setAuthValidationError(
          "Enter a valid email and password or username and password.",
        );
      }
      return;
    }
    if (
      relaxedLoginSubmit &&
      credentialMethod === "email" &&
      (!EMAIL_RE.test(authEmail.trim().toLowerCase()) || authPassword.length === 0)
    ) {
      setAuthValidationError(
        "Enter a valid email and password or username and password.",
      );
      return;
    }
    if (
      relaxedLoginSubmit &&
      credentialMethod === "username" &&
      (cleanAuthUsername.length < 3 || authPassword.length === 0)
    ) {
      setAuthValidationError(
        "Enter a valid email and password or username and password.",
      );
      return;
    }
    if (relaxedLoginSubmit && credentialMethod === "phone") {
      if (!phoneNumber.trim() || phoneValidationMessage(phoneNumber, phoneCountryCode)) {
        setAuthValidationError("Enter a valid phone number.");
        return;
      }
    }
    setAuthValidationError(null);
    if (showEmailFind) {
      return;
    }
    if (showEmailReset && passwordResetToken) {
      onResetPassword?.(passwordResetToken, resetPassword);
      return;
    }
    if (credentialMethod === "email") {
      const email = authEmail.trim().toLowerCase();
      const password = authPassword;
      if (authMode === "signup") {
        onEmailSignup?.(fullName.trim(), email, password);
        return;
      }
      onEmailLogin?.(email, password);
      return;
    }
    if (credentialMethod === "username") {
      const username = cleanAuthUsername;
      const password = authPassword;
      if (authMode === "signup") {
        onUsernameSignup?.(fullName.trim(), username, password);
        return;
      }
      onUsernameLogin?.(username, password);
      return;
    }
    const phoneInput = phoneAuthInput;
    const name = fullName.trim();
    if (!phoneInput) {
      return;
    }
    const validationError = phoneValidationMessage(phoneNumber, phoneCountryCode);
    if (validationError) {
      return;
    }
    if (authMode === "signup") {
      onCreateAccount(name, {
        ...phoneInput,
        sms_marketing_consent: smsMarketingConsent,
      });
      return;
    }
    onLogin(phoneInput);
  };

  const toggleGoalOption = (optionId: string) => {
    setSelectedGoalOptionIds((current) =>
      current.includes(optionId)
        ? current.filter((id) => id !== optionId)
        : [...current, optionId],
    );
  };

  const primaryGoalValue = selectedGoals[0] ?? "build_muscle";
  const primaryGoalHelp = goalHelpCopy[primaryGoalValue];
  const primaryGoalLabel =
    GOAL_OPTIONS.find((goal) => selectedGoalOptionIds.includes(goal.id))
      ?.label ??
    GOAL_OPTIONS.find((goal) => goal.value === primaryGoalValue)?.label ??
    goals.find((goal) => goal.value === primaryGoalValue)?.label ??
    "your goals";
  const trainingProfile = useMemo(
    () =>
      buildTrainingProfile({
        answers: personalityAnswers,
        daysPerWeek,
        experienceLevel,
      }),
    [daysPerWeek, experienceLevel, personalityAnswers],
  );

  return (
    <AuthThemeContext.Provider value={authTheme}>
      <KeyboardAvoidingView
        behavior={
          Platform.OS === "ios" && activeIndex !== AUTH_SLIDE_INDEX
            ? "padding"
            : undefined
        }
        keyboardVerticalOffset={statusBarInset}
        style={styles.root}
      >
      <ScrollView
        ref={scrollRef}
        bounces={false}
        horizontal
        keyboardShouldPersistTaps="handled"
        onMomentumScrollEnd={handleMomentumEnd}
        pagingEnabled
        scrollEnabled={false}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        style={styles.carousel}
      >
        {/* 00 / WELCOME — community onboarding entry */}
        <View style={[styles.slide, { width }]}>
          <View style={styles.welcome}>
            <WelcomeCreatorsVideo active={activeIndex === 0} />
            <LinearGradient
              colors={[
                "rgba(0,0,0,0.45)",
                "rgba(0,0,0,0.05)",
                "rgba(0,0,0,0.12)",
                "rgba(0,0,0,0.55)",
              ]}
              locations={[0, 0.35, 0.65, 1]}
              style={StyleSheet.absoluteFillObject}
              pointerEvents="none"
            />

            <View
              style={[
                styles.welcomeHeader,
                {
                  paddingTop:
                    (Platform.OS === "ios" ? statusBarInset : insets.top) +
                    (compactWelcome ? 10 : 16),
                },
              ]}
            >
              <View style={styles.wordmarkRow}>
                <Image
                  source={require("../../assets/vector-no-bg.png")}
                  style={[
                    styles.wordmarkLogo,
                    compactWelcome ? styles.wordmarkLogoCompact : null,
                  ]}
                  resizeMode="contain"
                />
                <Text
                  style={[
                    styles.wordmark,
                    compactWelcome ? styles.wordmarkCompact : null,
                  ]}
                >
                  Fit<Text style={styles.wordmarkAccent}>Fo</Text>
                </Text>
              </View>
            </View>

            <View style={styles.welcomeBody} />

            <View
              style={[
                styles.welcomeGroundSheet,
                compactWelcome ? styles.welcomeGroundSheetCompact : null,
                {
                  paddingBottom: Math.max(insets.bottom, 12) + 14,
                },
              ]}
            >
              <BlurView
                intensity={Platform.OS === "ios" ? 42 : 28}
                tint="dark"
                style={StyleSheet.absoluteFillObject}
              />
              <View style={styles.welcomeGroundSheetTint} />

              <View style={styles.welcomeHeroCopy}>
                <Text
                  style={[
                    styles.welcomeHeroHeadline,
                    compactWelcome ? styles.welcomeHeroHeadlineCompact : null,
                  ]}
                >
                  Train with experts.
                </Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  style={[
                    styles.welcomeHeroSub,
                    compactWelcome ? styles.welcomeHeroSubCompact : null,
                  ]}
                >
                  Join a coaching community or start without a code.
                </Text>
              </View>

              <View
                style={[
                  styles.bottomStack,
                  compactWelcome ? styles.bottomStackCompact : null,
                ]}
              >
                {onSelectCoachingCode ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="I have a coaching code"
                    onPress={onSelectCoachingCode}
                    style={({ pressed }) => [
                      styles.welcomePrimaryCta,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons color="#0A0A0A" name="key-outline" size={18} />
                    <Text style={styles.welcomePrimaryCtaText}>
                      I have a coaching code
                    </Text>
                  </Pressable>
                ) : (
                  <PrimaryButton label="I have a coaching code" onPress={handleGetStarted} />
                )}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="I don't have a coaching code"
                  onPress={handleGetStarted}
                  style={({ pressed }) => [
                    styles.welcomeSecondaryCta,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.welcomeSecondaryCtaText}>
                    I don't have a coaching code
                  </Text>
                </Pressable>

                {onSelectCoach ? (
                  <CoachButton onPress={onSelectCoach} />
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Log in"
                  onPress={() => onSelectMode("login")}
                  style={({ pressed }) => [
                    styles.welcomeLoginLink,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.welcomeLoginLinkText}>
                    Already have an account?{" "}
                    <Text style={styles.welcomeLoginLinkAccent}>Log in</Text>
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>

        {/* Login redirect — no account yet */}
        <SignupOnboardingIntroSlide
          back={back}
          isActive={activeIndex === SIGNUP_INTRO_SLIDE_INDEX}
          next={handleSignupIntroContinue}
          phone={formattedPhone || undefined}
          width={width}
        />

        {/* 01 / SEX */}
        <StepSlide
          back={back}
          canContinue={Boolean(sex)}
          code="SEX"
          index={1}
          next={next}
          title="Biological sex?"
          subtitle="Used for training baselines."
          width={width}
        >
          <View style={styles.optionList}>
            {sexOptions.map((option) => {
              const active = sex === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSex(option.value)}
                  style={[styles.sexOptionRow, active && styles.sexOptionRowActive]}
                >
                  <MaterialCommunityIcons
                    color={active ? colors.accent : colors.text}
                    name={option.icon}
                    size={28}
                  />
                  <View style={styles.sexOptionCopy}>
                    <Text
                      style={[
                        styles.sexOptionLabel,
                        active && styles.sexOptionLabelActive,
                      ]}
                    >
                      {option.label}
                    </Text>
                    <Text style={styles.sexOptionSub}>{option.sub}</Text>
                  </View>
                  <View style={[styles.sexRadio, active && styles.radioActive]}>
                    {active ? (
                      <Ionicons color={colors.onAccent} name="checkmark" size={14} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </StepSlide>

        {/* 02 / DOB */}
        <StepSlide
          back={back}
          bodyScrollEnabled={false}
          canContinue={hasValidBirthDate}
          code="DOB"
          index={2}
          next={next}
          title="When were you born?"
          subtitle="We use this to personalize your training."
          width={width}
        >
          <View style={styles.birthDateCard}>
            <View style={styles.birthDateRow}>
              <StatInput
                containerStyle={styles.birthDateFieldMonth}
                label="Month"
                maxLength={2}
                onChange={setBirthMonth}
                placeholder="MM"
                suffix=""
                value={birthMonth}
              />
              <StatInput
                containerStyle={styles.birthDateFieldDay}
                label="Day"
                maxLength={2}
                onChange={setBirthDay}
                placeholder="DD"
                suffix=""
                value={birthDay}
              />
              <StatInput
                containerStyle={styles.birthDateFieldYear}
                label="Year"
                maxLength={4}
                onChange={setBirthYear}
                placeholder={suggestedBirthYear}
                suffix=""
                value={birthYear}
              />
            </View>
            <View style={styles.ageMetricRow}>
              <Text style={styles.fieldLabel}>Age</Text>
              <Text style={styles.ageMetricValue}>
                {hasValidBirthDate && computedAge != null ? computedAge : "—"}
              </Text>
            </View>
            {!hasValidBirthDate && (birthMonth || birthDay || birthYear) ? (
              <Text style={styles.ageMetricHint}>Enter a valid month, day, and year.</Text>
            ) : null}
          </View>
        </StepSlide>

        {/* 03 / GOALS */}
        <StepSlide
          back={back}
          bodyScrollEnabled={false}
          canContinue={selectedGoals.length > 0}
          code="GOALS"
          compact
          index={3}
          next={next}
          title="What are you training for?"
          subtitle="Search and pick everything that fits."
          width={width}
        >
          <OnboardingGoalsPicker
            accent={colors.accent}
            border={colors.border}
            isDark={colors.isDark}
            onAccent={colors.onAccent}
            onToggleOption={toggleGoalOption}
            selectedOptionIds={selectedGoalOptionIds}
            surface={colors.surface}
            textMuted={colors.textMuted}
            textPrimary={colors.text}
            textSecondary={colors.textSecondary}
          />
        </StepSlide>

        {/* 04 / GOAL INSIGHT — validation after goals */}
        <OnboardingMilestoneSlide
          back={back}
          centerBody
          code="INSIGHT"
          index={4}
          isActive={activeIndex === 5}
          next={next}
          subtitle="Based on what you told us."
          title="You're in the right place."
          width={width}
        >
          <OnboardingCommunityProofCard
            count={communityUserCount}
            goalHelp={primaryGoalHelp}
            isActive={activeIndex === 5}
            topStreaks={topStreaks}
          />
        </OnboardingMilestoneSlide>

        {/* 05 / WEIGHT */}
        <StepSlide
          back={back}
          canContinue={hasValidWeight}
          code="WEIGHT"
          index={5}
          next={next}
          title="What's your weight?"
          subtitle="Your starting point for progress tracking."
          width={width}
        >
          <View style={styles.measurementsStack}>
            <MeasurementUnitsToggle
              onChange={handleUnitSystemChange}
              unitSystem={unitSystem}
            />
            <View style={styles.statsCard}>
              {unitSystem === "metric" ? (
                <View style={styles.fieldGrid}>
                  <StatInput decimal label="Weight" onChange={setWeightKg} suffix="kg" value={weightKg} />
                </View>
              ) : (
                <View style={styles.fieldGrid}>
                  <StatInput label="Weight" onChange={setWeightLbs} suffix="lb" value={weightLbs} />
                </View>
              )}
            </View>
          </View>
        </StepSlide>

        {/* 06 / HEIGHT */}
        <StepSlide
          back={back}
          canContinue={hasValidHeight}
          code="HEIGHT"
          index={6}
          next={next}
          title="What's your height?"
          subtitle="Helps calibrate volume and recovery."
          width={width}
        >
          <View style={styles.measurementsStack}>
            <MeasurementUnitsToggle
              onChange={handleUnitSystemChange}
              unitSystem={unitSystem}
            />
            <View style={styles.statsCard}>
              {unitSystem === "metric" ? (
                <View style={styles.fieldGrid}>
                  <StatInput label="Height" onChange={setHeightCm} suffix="cm" value={heightCm} />
                </View>
              ) : (
                <View style={styles.fieldGrid}>
                  <StatInput label="Feet" onChange={setHeightFeet} suffix="ft" value={heightFeet} />
                  <StatInput label="Inches" onChange={setHeightInches} suffix="in" value={heightInches} />
                </View>
              )}
            </View>
          </View>
        </StepSlide>

        {/* 07 / EXPERIENCE */}
        <StepSlide
          back={back}
          canContinue
          code="LEVEL"
          index={7}
          next={next}
          title="What's your experience level?"
          subtitle="Sets starting intensity and progression."
          width={width}
        >
          <View style={styles.optionList}>
            {experienceOptions.map((option) => (
              <OptionRow
                key={option.value}
                active={experienceLevel === option.value}
                label={option.label}
                meter={option.meter}
                onPress={() => setExperienceLevel(option.value)}
                sub={option.sub}
              />
            ))}
          </View>
        </StepSlide>

        {/* 08 / FREQUENCY */}
        <StepSlide
          back={back}
          canContinue
          code="FREQUENCY"
          index={8}
          next={next}
          title="How often do you train?"
          subtitle="Weekly sessions you can realistically commit to."
          width={width}
        >
          <DayFrequencySelector
            value={daysPerWeek}
            options={dayOptions}
            onChange={setDaysPerWeek}
          />
          <Text style={styles.daySelectorSub}>{daysPerWeekSub(daysPerWeek)}</Text>
        </StepSlide>

        {PERSONALITY_QUIZ_QUESTIONS.map((question, questionIndex) => {
          const selectedValue = personalityAnswers[question.key];
          return (
            <PersonalityQuizSlide
              key={question.key}
              back={back}
              currentStep={9 + questionIndex}
              next={next}
              onSelect={(value) =>
                setPersonalityAnswers((current) => ({
                  ...current,
                  [question.key]: value,
                }) as OnboardingPersonalityAnswers)
              }
              question={question}
              selectedValue={selectedValue}
              themeMode={themeMode}
              totalSteps={ONBOARDING_STEP_COUNT}
              width={width}
            />
          );
        })}

        <ProfileBuildingSlide
          back={back}
          currentStep={13}
          isActive={activeIndex === PROFILE_BUILD_SLIDE_INDEX}
          next={next}
          themeMode={themeMode}
          totalSteps={ONBOARDING_STEP_COUNT}
          width={width}
        />

        <TrainingProfileRevealSlide
          back={back}
          currentStep={13}
          isActive={activeIndex === PROFILE_REVEAL_SLIDE_INDEX}
          next={next}
          profile={trainingProfile}
          themeMode={themeMode}
          totalSteps={ONBOARDING_STEP_COUNT}
          width={width}
        />

        <BeforeAfterSlide
          back={back}
          currentStep={14}
          next={next}
          themeMode={themeMode}
          totalSteps={ONBOARDING_STEP_COUNT}
          width={width}
        />

        <TrainingMethodSlide
          back={back}
          currentStep={14}
          next={next}
          themeMode={themeMode}
          totalSteps={ONBOARDING_STEP_COUNT}
          width={width}
        />

        <PlanBlueprintSlide
          back={back}
          commitment={personalityAnswers.minimumCommitment}
          currentStep={14}
          daysPerWeek={daysPerWeek}
          goalLabel={primaryGoalLabel}
          next={next}
          profile={trainingProfile}
          themeMode={themeMode}
          totalSteps={ONBOARDING_STEP_COUNT}
          width={width}
        />

        <OnboardingReviewScreen
          daysPerWeek={daysPerWeek}
          goal={selectedGoals[0] ?? null}
          onBack={back}
          onContinue={next}
          storiesOnly
          themeMode={themeMode}
          width={width}
        />

        {/* 15 / HANDLE */}
        <StepSlide
          back={back}
          canContinue={canContinueFromUsername}
          code="HANDLE"
          index={15}
          next={next}
          title="Claim your handle."
          subtitle="Your identifier on Fitfo. Locked when you sign up."
          width={width}
        >
          <View style={styles.usernameCard}>
            <View style={styles.usernameInputShell}>
              <Text style={styles.usernameAtSign}>@</Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={colors.isDark ? "dark" : "light"}
                onChangeText={(value) =>
                  setProposedUsername(
                    value.toLowerCase().replace(/[^a-z0-9_]/g, ""),
                  )
                }
                placeholder="fitfo_lifter"
                placeholderTextColor={colors.inputPlaceholder}
                returnKeyType="done"
                style={styles.usernameInput}
                value={proposedUsername}
              />
              {usernameAvailability === "checking" ? (
                <ActivityIndicator color={colors.accent} size="small" />
              ) : usernameAvailability === "available" ? (
                <Ionicons color={colors.success} name="checkmark-circle" size={22} />
              ) : usernameAvailability === "taken" ? (
                <Ionicons color={colors.error} name="close-circle" size={22} />
              ) : null}
            </View>
            <Text
              style={[
                styles.usernameHint,
                usernameAvailability === "available" && styles.usernameHintValid,
                usernameAvailability === "taken" && styles.usernameHintError,
              ]}
            >
              {getProposedUsernameHint(
                proposedUsername,
                cleanProposedUsername,
                isUsernameFormatValid,
                usernameAvailability,
              )}
            </Text>
          </View>
        </StepSlide>

        <View style={[styles.slide, { width }]}>
          <OnboardingAmbientGradient />
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            keyboardVerticalOffset={0}
            style={styles.authSlideKeyboardRoot}
          >
          <ScrollView
            ref={authScrollRef}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.authSlideScroll}
            contentContainerStyle={[
              styles.authSlideScrollContent,
              {
                paddingTop: ONBOARDING_EDGE_PAD + insets.top,
                paddingBottom: Math.max(insets.bottom, 16) + 16,
              },
            ]}
          >
            <Pressable
              accessibilityLabel="Back to welcome"
              accessibilityRole="button"
              hitSlop={12}
              onPress={handleAuthBack}
              style={({ pressed }) => [
                styles.authSlideBackBtn,
                pressed ? styles.pressed : null,
              ]}
            >
              <Ionicons color={colors.textSecondary} name="chevron-back" size={24} />
            </Pressable>
            <View style={styles.authSlideMain}>
              <View style={styles.authSlideHeader}>
                <Text
                  style={[
                    styles.authTitle,
                    (authMode === "login" || authMode === "signup") &&
                    !(isReviewMode && !isReviewAuthSlide)
                      ? styles.authTitleLogin
                      : null,
                  ]}
                >
                  {isReviewMode && !isReviewAuthSlide
                    ? "Review\nYour Setup"
                    : showEmailReset
                      ? "Choose a Password"
                      : showEmailFind
                        ? "Find Your Account"
                        : authMode === "login"
                          ? "Welcome Back"
                          : "Save Your Setup"}
                  <Text style={styles.authDot}>.</Text>
                </Text>
                <Text style={styles.authSub}>
                  {isReviewMode && !isReviewAuthSlide
                    ? "Make any changes you want, then continue to Instagram."
                    : showEmailReset
                      ? "Enter a new password for your account."
                      : showEmailFind
                        ? "Search by email, username, phone, or name. Whatever you still remember."
                        : authMode === "login"
                          ? "Log in to pick up where you left off."
                          : "Create an account so your progress syncs."}
                </Text>
              </View>

              <View style={styles.authCard}>
                {!(isReviewMode && !isReviewAuthSlide) &&
                !hideStandardAuthChrome &&
                (isAppleAvailable ||
                  (isGoogleSignInAvailable() && Boolean(onGoogleSignIn))) ? (
                  <>
                    <View style={styles.socialButtons}>
                      {isAppleAvailable ? (
                        <AppleSignInButton
                          disabled={isSubmitting || isAppleSubmitting}
                          onPress={onAppleSignIn}
                          themeMode={themeMode}
                        />
                      ) : null}
                      {isGoogleSignInAvailable() && onGoogleSignIn ? (
                        <GoogleSignInButton
                          disabled={isSubmitting || isGoogleSubmitting}
                          onPress={onGoogleSignIn}
                          themeMode={themeMode}
                        />
                      ) : null}
                    </View>
                    <View style={styles.orRow}>
                      <View style={styles.orLine} />
                      <Text style={styles.orText}>or</Text>
                      <View style={styles.orLine} />
                    </View>
                  </>
                ) : null}

                {showEmailFind ? (
                  <FindAccountPanel
                    initialCountryCode={phoneCountryCode}
                    isAppleAvailable={isAppleAvailable}
                    isGoogleAvailable={
                      isGoogleSignInAvailable() && Boolean(onGoogleSignIn)
                    }
                    onAppleSignIn={onAppleSignIn}
                    onBack={() => {
                      setFindAccountSignInChosen(false);
                      setEmailAuthStep("signin");
                      onClearPasswordResetToken?.();
                    }}
                    onGoogleSignIn={onGoogleSignIn}
                    onUseEmailPassword={(email) => {
                      handleFindAccountSignInChoice();
                      setCredentialMethod("email");
                      if (email) {
                        setAuthEmail(email);
                      }
                      setAuthPassword("");
                    }}
                    onUsePhoneOtp={(phoneLocal, countryCode) => {
                      handleFindAccountSignInChoice();
                      setCredentialMethod("phone");
                      if (phoneLocal) {
                        setPhoneNumber(phoneLocal);
                      }
                      if (countryCode) {
                        setPhoneCountryCode(countryCode);
                      }
                    }}
                    onUseUsernamePassword={(username) => {
                      handleFindAccountSignInChoice();
                      setCredentialMethod("username");
                      if (username) {
                        setAuthUsername(normalizeUsernameInput(username));
                      }
                      setAuthPassword("");
                    }}
                    themeMode={themeMode}
                  />
                ) : (
                  <>
                {authMode === "signup" && !showEmailReset ? (
                  <Field
                    icon="person-outline"
                    label="Full Name"
                    onChangeText={setFullName}
                    placeholder="Alex Rivera"
                    value={fullName}
                  />
                ) : null}

                {credentialMethod === "email" ? (
                  showEmailReset ? (
                    <>
                      <Field
                        autoCapitalize="none"
                        autoComplete="password-new"
                        autoCorrect={false}
                        icon="lock-closed-outline"
                        keyboardAppearance={colors.isDark ? "dark" : "light"}
                        label="New Password"
                        onChangeText={setResetPassword}
                        passwordRules="minlength: 8;"
                        placeholder="At least 8 characters"
                        secureTextEntry
                        translatePlaceholder={false}
                        value={resetPassword}
                      />
                      <Field
                        autoCapitalize="none"
                        autoComplete="password-new"
                        autoCorrect={false}
                        icon="lock-closed-outline"
                        keyboardAppearance={colors.isDark ? "dark" : "light"}
                        label="Confirm Password"
                        onChangeText={setResetPasswordConfirm}
                        passwordRules="minlength: 8;"
                        placeholder="Repeat your password"
                        secureTextEntry
                        translatePlaceholder={false}
                        value={resetPasswordConfirm}
                      />
                    </>
                  ) : (
                    <>
                      <Field
                        autoCapitalize="none"
                        autoComplete="email"
                        autoCorrect={false}
                        icon="mail-outline"
                        keyboardAppearance={colors.isDark ? "dark" : "light"}
                        keyboardType="email-address"
                        label="Email"
                        onChangeText={(value) => setAuthEmail(value.trim())}
                        placeholder="you@example.com"
                        translatePlaceholder={false}
                        value={authEmail}
                      />
                      <Field
                        autoCapitalize="none"
                        autoComplete={authMode === "signup" ? "password-new" : "password"}
                        autoCorrect={false}
                        icon="lock-closed-outline"
                        keyboardAppearance={colors.isDark ? "dark" : "light"}
                        label="Password"
                        onChangeText={setAuthPassword}
                        passwordRules={authMode === "signup" ? "minlength: 8;" : undefined}
                        placeholder={
                          authMode === "signup" ? "At least 8 characters" : "Your password"
                        }
                        secureTextEntry
                        translatePlaceholder={false}
                        value={authPassword}
                      />
                      {authMode === "login" ? (
                        <View style={styles.forgotPasswordRow}>
                          {onEmailLoginWithCode ? (
                            <Pressable
                              accessibilityRole="button"
                              disabled={!canReceiveEmailCode}
                              onPress={handleReceiveEmailCode}
                              style={({ pressed }) => [
                                styles.forgotPasswordBtn,
                                styles.forgotPasswordBtnInline,
                                !canReceiveEmailCode && styles.forgotPasswordBtnDisabled,
                                pressed && canReceiveEmailCode && styles.pressed,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.forgotPasswordText,
                                  !canReceiveEmailCode && styles.forgotPasswordTextDisabled,
                                ]}
                              >
                                Receive code via email
                              </Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            onPress={openFindAccount}
                            style={({ pressed }) => [
                              styles.forgotPasswordBtn,
                              styles.forgotPasswordBtnInline,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={styles.forgotPasswordText}>Can&apos;t sign in?</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </>
                  )
                ) : credentialMethod === "username" ? (
                  <>
                    <Field
                      autoCapitalize="none"
                      autoCorrect={false}
                      icon="at-outline"
                      label="Username"
                      onChangeText={(value) => setAuthUsername(normalizeUsernameInput(value))}
                      placeholder="yourname"
                      value={authUsername}
                    />
                    <Field
                      autoCapitalize="none"
                      autoComplete={authMode === "signup" ? "password-new" : "password"}
                      autoCorrect={false}
                      icon="lock-closed-outline"
                      keyboardAppearance={colors.isDark ? "dark" : "light"}
                      label="Password"
                      onChangeText={setAuthPassword}
                      passwordRules={authMode === "signup" ? "minlength: 8;" : undefined}
                      placeholder={authMode === "signup" ? "At least 8 characters" : "Your password"}
                      secureTextEntry
                      translatePlaceholder={false}
                      value={authPassword}
                    />
                    {authMode === "login" ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={openFindAccount}
                        style={({ pressed }) => [
                          styles.forgotPasswordBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.forgotPasswordText}>Can&apos;t sign in?</Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : (
                  <>
                    <PhoneNumberField
                      countryCode={phoneCountryCode}
                      onChangeText={setPhoneNumber}
                      onCountryCodeChange={setPhoneCountryCode}
                      themeMode={themeMode}
                      value={phoneNumber}
                      variant="auth"
                    />
                    {authMode === "login" ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={openFindAccount}
                        style={({ pressed }) => [
                          styles.forgotPasswordBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.forgotPasswordText}>Can&apos;t sign in?</Text>
                      </Pressable>
                    ) : null}
                  </>
                )}

                {notice ? (
                  <View style={styles.noticeCard}>
                    <Text style={styles.noticeText}>{notice}</Text>
                  </View>
                ) : null}
                {error || authValidationError ? (
                  <View style={styles.errorCard}>
                    <Text style={styles.errorText}>{error || authValidationError}</Text>
                  </View>
                ) : null}

                {showEmailReset ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setEmailAuthStep("signin");
                      setResetPassword("");
                      setResetPasswordConfirm("");
                      onClearPasswordResetToken?.();
                    }}
                    style={({ pressed }) => [
                      styles.backToSignInBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.backToSignInText}>Back to sign in</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityState={{ disabled: !canSubmit }}
                  onPress={handleSubmit}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    !canSubmit && styles.submitBtnDisabled,
                    pressed && canSubmit && styles.pressed,
                  ]}
                >
                  {isSubmitting || isPasswordSubmitting || isPasswordResetSubmitting ? (
                    <>
                      <ActivityIndicator color="#0A0A0A" size="small" />
                      <Text style={styles.submitBtnText}>
                        {showEmailReset
                          ? "Updating Password"
                          : isReviewMode && !isReviewAuthSlide
                            ? "Continuing"
                            : credentialMethod !== "phone"
                              ? authMode === "signup"
                                ? "Creating Account"
                                : "Signing In"
                              : "Sending Code"}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.submitBtnText}>
                        {showEmailReset
                          ? "Update Password"
                          : isReviewMode && !isReviewAuthSlide
                            ? "Continue"
                            : credentialMethod !== "phone"
                              ? authMode === "signup"
                                ? "Create Account"
                                : "Sign In"
                              : "Send Code"}
                      </Text>
                      <Ionicons color="#0A0A0A" name="arrow-forward" size={18} />
                    </>
                  )}
                </Pressable>
                  </>
                )}

                {!(isReviewMode && !isReviewAuthSlide) &&
                !hideStandardAuthChrome &&
                (onEmailSignup ||
                  onEmailLogin ||
                  onUsernameSignup ||
                  onUsernameLogin) ? (
                  <View style={styles.credentialAltSection}>
                    <View style={styles.credentialAltHeader}>
                      <View style={styles.orLine} />
                      <Text style={styles.credentialAltLabel}>
                        {authMode === "login"
                          ? "Other ways to sign in"
                          : "Other ways to sign up"}
                      </Text>
                      <View style={styles.orLine} />
                    </View>
                    <View style={styles.credentialSwitchRow}>
                    {(
                      [
                        credentialMethod !== "phone"
                          ? ({
                              key: "phone",
                              label: "Phone",
                              icon: "call-outline",
                            } as const)
                          : null,
                        credentialMethod !== "email" && (onEmailSignup || onEmailLogin)
                          ? ({
                              key: "email",
                              label: "Email",
                              icon: "mail-outline",
                            } as const)
                          : null,
                        credentialMethod !== "username" &&
                        (onUsernameSignup || onUsernameLogin)
                          ? ({
                              key: "username",
                              label: "Username",
                              icon: "at-outline",
                            } as const)
                          : null,
                      ].filter(Boolean) as Array<{
                        key: AuthCredentialMethod;
                        label: string;
                        icon: keyof typeof Ionicons.glyphMap;
                      }>
                    ).map((option) => (
                      <Pressable
                        key={option.key}
                        accessibilityLabel={`Use ${option.label.toLowerCase()} instead`}
                        accessibilityRole="button"
                        onPress={() => {
                          setCredentialMethod(option.key);
                          if (option.key !== "email") {
                            setEmailAuthStep("signin");
                            onClearPasswordResetToken?.();
                          }
                        }}
                        style={({ pressed }) => [
                          styles.credentialSwitchBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Ionicons color={colors.textMuted} name={option.icon} size={15} />
                        <Text numberOfLines={1} style={styles.credentialSwitchBtnText}>
                          {option.label}
                        </Text>
                      </Pressable>
                    ))}
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
            <Text style={styles.legal}>
              <Text
                accessibilityRole="link"
                onPress={() => void Linking.openURL(PRIVACY_URL)}
                style={styles.legalLink}
              >
                Privacy Policy
              </Text>
              {" & "}
              <Text
                accessibilityRole="link"
                onPress={() => void Linking.openURL(TERMS_URL)}
                style={styles.legalLink}
              >
                Terms
              </Text>
            </Text>
          </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
      {onThemeModeChange ? (
        <ThemePreferenceModal
          onContinue={handleThemeModalContinue}
          onDismiss={() => setIsThemeModalVisible(false)}
          onThemeModeChange={onThemeModeChange}
          themeMode={themeMode}
          visible={isThemeModalVisible}
        />
      ) : null}
    </AuthThemeContext.Provider>
  );
}

function ThemePreferenceModal({
  onContinue,
  onDismiss,
  onThemeModeChange,
  themeMode,
  visible,
}: {
  onContinue: () => void;
  onDismiss: () => void;
  onThemeModeChange: (mode: ThemeMode) => void;
  themeMode: ThemeMode;
  visible: boolean;
}) {
  const { colors, styles } = useAuthTheme();
  const isDarkModeSelected = themeMode === "dark";

  return (
    <FitFoModal
      animationType="fade"
      transparent
      visible={visible}
      onRequestClose={onDismiss}
    >
      <View style={styles.themeModalRoot} accessibilityViewIsModal>
        <Pressable
          accessibilityLabel="Close theme picker"
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.themeModalBackdrop}
        >
          <BlurView
            intensity={Platform.OS === "ios" ? 48 : 72}
            style={styles.themeModalBlur}
            tint={colors.isDark ? "dark" : "light"}
          />
          <View
            pointerEvents="none"
            style={[
              styles.themeModalTint,
              colors.isDark
                ? { backgroundColor: "rgba(0, 0, 0, 0.52)" }
                : { backgroundColor: "rgba(18, 25, 48, 0.28)" },
            ]}
          />
        </Pressable>
        <View style={styles.themeModalCard}>
          <Text accessibilityRole="header" style={styles.themeModalTitle}>
            Choose your look
          </Text>
          <Text style={styles.themeModalBody}>
            Turn on dark mode for a dimmer canvas, or leave it off for light mode.
          </Text>
          <AuthSettingToggle
            accessibilityLabel="Dark mode"
            body={
              isDarkModeSelected
                ? "Easier on the eyes at night."
                : "Brighter canvas for daytime."
            }
            icon={isDarkModeSelected ? "moon-outline" : "sunny-outline"}
            onValueChange={(enabled) => {
              onThemeModeChange(enabled ? "dark" : "light");
            }}
            title={isDarkModeSelected ? "Dark mode" : "Light mode"}
            value={isDarkModeSelected}
          />
          <PrimaryButton
            label="Continue"
            onPress={onContinue}
            style={styles.themeModalContinueButton}
          />
        </View>
      </View>
    </FitFoModal>
  );
}

function streakLeaderDisplayName(entry: AppTopStreakEntry): string {
  const fullName = entry.full_name?.trim();
  if (fullName) {
    const first = fullName.split(/\s+/).filter(Boolean)[0];
    if (first) return first;
  }
  const username = entry.username?.trim().replace(/^@/, "");
  if (username) return username;
  return "Athlete";
}

function OnboardingCommunityProofCard({
  count,
  goalHelp,
  isActive,
  topStreaks,
}: {
  count: number;
  goalHelp: { phrase: string; bullets: string[] };
  isActive: boolean;
  topStreaks: AppTopStreakEntry[];
}) {
  const { colors, styles } = useAuthTheme();
  const cardOpacity = useRef(new Animated.Value(0)).current;
  const cardScale = useRef(new Animated.Value(0.96)).current;
  const cardY = useRef(new Animated.Value(14)).current;

  useEffect(() => {
    if (!isActive) {
      cardOpacity.setValue(0);
      cardScale.setValue(0.96);
      cardY.setValue(14);
      return;
    }

    Animated.parallel([
      Animated.timing(cardOpacity, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(cardScale, {
        toValue: 1,
        friction: 7,
        tension: 90,
        useNativeDriver: true,
      }),
      Animated.timing(cardY, {
        toValue: 0,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [cardOpacity, cardScale, cardY, isActive]);

  return (
    <Animated.View
      style={[
        styles.communityProofCard,
        {
          opacity: cardOpacity,
          transform: [{ scale: cardScale }, { translateY: cardY }],
        },
      ]}
    >
      <View style={styles.communityProofTop}>
        <View style={styles.communityProofBrandRow}>
          <Image
            resizeMode="contain"
            source={require("../../assets/vector-no-bg.png")}
            style={styles.communityProofLogo}
          />
          <Text style={styles.communityProofBrand}>FitFo</Text>
        </View>

        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.65}
          numberOfLines={1}
          style={styles.communityProofCount}
        >
          {count.toLocaleString()}
        </Text>
        <Text style={styles.communityProofCaption}>people FitFo has helped</Text>

        <View style={styles.communityProofDivider} />

        <Text style={styles.communityProofSummary}>
          FitFo helps with{" "}
          <Text style={styles.milestoneSummaryAccent}>{goalHelp.phrase}</Text>.
        </Text>
        <View style={styles.communityProofBullets}>
          {goalHelp.bullets.map((bullet) => (
            <Text key={bullet} style={styles.communityProofBullet}>
              {bullet}
            </Text>
          ))}
        </View>
      </View>

      {topStreaks.length > 0 ? (
        <View style={styles.communityProofStreaks}>
          <View style={styles.communityProofStreakHeader}>
            <Text style={styles.communityProofStreakEyebrow}>TOP STREAKS</Text>
            <Text style={styles.communityProofStreakLove}>
              We love people who show up.
            </Text>
          </View>
          {topStreaks.map((leader, index) => {
            const avatarUri = leader.avatar_url?.trim() || null;
            return (
              <View
                key={leader.user_id}
                style={[
                  styles.communityProofStreakRow,
                  index > 0 && styles.communityProofStreakRowBorder,
                ]}
              >
                {avatarUri ? (
                  <Image
                    accessibilityIgnoresInvertColors
                    source={{ uri: avatarUri }}
                    style={styles.communityProofStreakAvatar}
                  />
                ) : (
                  <View style={styles.communityProofStreakAvatarFallback}>
                    <Text style={styles.communityProofStreakAvatarInitial}>
                      {streakLeaderDisplayName(leader).slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={styles.communityProofStreakCopy}>
                  <Text
                    numberOfLines={1}
                    style={styles.communityProofStreakName}
                  >
                    {streakLeaderDisplayName(leader)}
                  </Text>
                  <Text style={styles.communityProofStreakMeta}>
                    Current streak
                  </Text>
                </View>
                <View style={styles.communityProofStreakBadge}>
                  <Ionicons color={colors.accent} name="flame" size={13} />
                  <Text style={styles.communityProofStreakDays}>
                    {leader.current_streak_days}d
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </Animated.View>
  );
}

function OnboardingMilestoneSlide({
  back,
  centerBody = false,
  children,
  code,
  index,
  isActive,
  next,
  subtitle,
  title,
  width,
}: {
  back: () => void;
  centerBody?: boolean;
  children: ReactNode;
  code?: string;
  index: number;
  isActive: boolean;
  next: () => void;
  subtitle: string;
  title: string;
  width: number;
}) {
  const { colors, styles } = useAuthTheme();
  const insets = useSafeAreaInsets();
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const titleY = useRef(new Animated.Value(18)).current;
  const subtitleOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActive) {
      titleOpacity.setValue(0);
      titleY.setValue(18);
      subtitleOpacity.setValue(0);
      return;
    }

    Animated.stagger(90, [
      Animated.parallel([
        Animated.timing(titleOpacity, {
          toValue: 1,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(titleY, {
          toValue: 0,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(subtitleOpacity, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    ]).start();
  }, [isActive, subtitleOpacity, titleOpacity, titleY]);

  const stepCode = String(index).padStart(2, "0");

  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View style={[styles.stepSlide, getOnboardingStepEdgeStyle(insets)]}>
        <View style={styles.progressShell}>
          <View style={styles.progressEyebrowRow}>
            <Text translate={false} style={styles.progressText}>
              {stepCode}{code ? ` // ${code}` : ""}
            </Text>
            <Text translate={false} style={styles.progressCount}>
              {index} / {ONBOARDING_STEP_COUNT}
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${(index / ONBOARDING_STEP_COUNT) * 100}%` },
              ]}
            />
          </View>
        </View>

        <View style={styles.stepHeader}>
          <Animated.Text
            adjustsFontSizeToFit
            minimumFontScale={0.72}
            numberOfLines={1}
            style={[
              styles.stepTitle,
              styles.stepTitleTight,
              { opacity: titleOpacity, transform: [{ translateY: titleY }] },
            ]}
          >
            {title}
          </Animated.Text>
          <Animated.Text style={[styles.bodyText, { opacity: subtitleOpacity }]}>
            {subtitle}
          </Animated.Text>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.milestoneBodyScrollContent,
            centerBody ? styles.milestoneBodyScrollContentCentered : null,
          ]}
          scrollEnabled={!centerBody}
          showsVerticalScrollIndicator={false}
          style={styles.stepBodyScroll}
        >
          {children}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={back}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color={colors.textSecondary} name="chevron-back" size={22} />
          </Pressable>
          <PrimaryButton label="Continue" onPress={next} />
        </View>
      </View>
    </View>
  );
}

const SIGNUP_INTRO_NEXT_STEPS = [
  "Answer a few quick questions",
  "Get a plan matched to your goals",
  "Takes about 2 minutes",
] as const;

function SignupOnboardingIntroSlide({
  back,
  isActive,
  next,
  phone,
  width,
}: {
  back: () => void;
  isActive: boolean;
  next: () => void;
  phone?: string;
  width: number;
}) {
  const { colors, styles } = useAuthTheme();
  const insets = useSafeAreaInsets();
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const titleY = useRef(new Animated.Value(14)).current;
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const leadOpacity = useRef(new Animated.Value(0)).current;
  const stepsOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActive) {
      titleOpacity.setValue(0);
      titleY.setValue(14);
      logoOpacity.setValue(0);
      leadOpacity.setValue(0);
      stepsOpacity.setValue(0);
      return;
    }

    Animated.stagger(80, [
      Animated.timing(logoOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.parallel([
        Animated.timing(titleOpacity, {
          toValue: 1,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(titleY, {
          toValue: 0,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(leadOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(stepsOpacity, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    ]).start();
  }, [isActive, leadOpacity, logoOpacity, stepsOpacity, titleOpacity, titleY]);

  return (
    <View style={[styles.slide, styles.signupIntroOuter, { width }]}>
      <OnboardingAmbientGradient />
      <View
        style={styles.signupIntroSlide}
      >
        <View
          style={[
            styles.signupIntroInner,
            getOnboardingStepEdgeStyle(insets),
          ]}
        >
        <Animated.View style={[styles.signupIntroLogoHeader, { opacity: logoOpacity }]}>
          <View style={styles.wordmarkRow}>
            <Image
              accessibilityIgnoresInvertColors
              source={require("../../assets/vector-no-bg.png")}
              resizeMode="contain"
              style={styles.signupIntroLogo}
            />
            <Text style={styles.wordmark}>
              Fit<Text style={styles.wordmarkAccent}>Fo</Text>
            </Text>
          </View>
        </Animated.View>

        <View style={styles.signupIntroBlock}>
          <View style={[styles.stepHeader, styles.signupIntroHeader]}>
            <Animated.Text
              style={[
                styles.stepTitle,
                { opacity: titleOpacity, transform: [{ translateY: titleY }] },
              ]}
            >
              No account found.
            </Animated.Text>
          </View>

          <Animated.View style={[styles.signupIntroLead, { opacity: leadOpacity }]}>
            <Text style={styles.bodyText}>
              {phone
                ? "Set up a new profile for this number."
                : "Set up a new profile to get started."}
            </Text>
            {phone ? (
              <View style={styles.signupIntroPhoneChip}>
                <Text translate={false} style={styles.signupIntroPhone}>
                  {phone}
                </Text>
              </View>
            ) : null}
          </Animated.View>

          <Animated.View style={[styles.signupIntroSteps, { opacity: stepsOpacity }]}>
            <Text translate={false} style={styles.signupIntroStepsLabel}>
              WHAT&apos;S NEXT
            </Text>
            {SIGNUP_INTRO_NEXT_STEPS.map((step) => (
              <View key={step} style={styles.signupIntroStepRow}>
                <View style={styles.signupIntroStepDot} />
                <Text style={styles.signupIntroStepText}>{step}</Text>
              </View>
            ))}
          </Animated.View>
        </View>

        <View style={styles.stepBody} />

        <View style={styles.footer}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={back}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color={colors.textSecondary} name="chevron-back" size={22} />
          </Pressable>
          <PrimaryButton label="Continue" onPress={next} />
        </View>
        </View>
      </View>
    </View>
  );
}

function StepSlide({
  back,
  bodyScrollEnabled = true,
  canContinue,
  children,
  code,
  compact,
  continueLabel = "Continue",
  index,
  next,
  overlay,
  showContinue = true,
  subtitle,
  title,
  translateCopy = true,
  width,
}: {
  back: () => void;
  bodyScrollEnabled?: boolean;
  canContinue: boolean;
  children: ReactNode;
  code?: string;
  compact?: boolean;
  continueLabel?: string;
  index: number;
  next: () => void;
  overlay?: ReactNode;
  showContinue?: boolean;
  subtitle: string;
  title: string;
  translateCopy?: boolean;
  width: number;
}) {
  const { colors, styles } = useAuthTheme();
  const insets = useSafeAreaInsets();
  const { height: stepWindowHeight } = useWindowDimensions();
  const onboardingTight = stepWindowHeight < 720;
  const stepCode = String(index).padStart(2, "0");
  return (
    <View style={[styles.slide, { width }]}>
      <OnboardingAmbientGradient />
      <View
        style={[
          styles.stepSlide,
          compact && styles.stepSlideCompact,
          onboardingTight && styles.stepSlideTight,
          getOnboardingStepEdgeStyle(insets),
        ]}
      >
        <View style={styles.progressShell}>
          <View style={styles.progressEyebrowRow}>
            <Text translate={false} style={styles.progressText}>
              {stepCode}{code ? ` // ${code}` : ""}
            </Text>
            <Text translate={false} style={styles.progressCount}>
              {index} / {ONBOARDING_STEP_COUNT}
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${(index / ONBOARDING_STEP_COUNT) * 100}%` }]} />
          </View>
        </View>
        <View style={styles.stepHeader}>
          <Text
            translate={translateCopy}
            style={[styles.stepTitle, onboardingTight && styles.stepTitleTight]}
          >
            {title}
          </Text>
          <Text
            translate={translateCopy}
            style={[styles.bodyText, onboardingTight && styles.stepSubtitleTight]}
          >
            {subtitle}
          </Text>
        </View>
        {bodyScrollEnabled ? (
          <ScrollView
            contentContainerStyle={[
              styles.stepBodyScrollContent,
              compact && styles.stepBodyScrollContentCompact,
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.stepBodyScroll}
          >
            {children}
          </ScrollView>
        ) : (
          <View
            style={[
              styles.stepBodyScroll,
              styles.stepBodyScrollContent,
              styles.stepBodyScrollContentFill,
              compact
                ? styles.stepBodyScrollContentCompact
                : styles.stepBodyScrollContentCentered,
            ]}
          >
            {children}
          </View>
        )}
        {overlay}
        <View style={styles.footer}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={back}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.pressed : null,
            ]}
          >
            <Ionicons color={colors.textSecondary} name="chevron-back" size={22} />
          </Pressable>
          {showContinue ? (
            <PrimaryButton
              disabled={!canContinue}
              label={continueLabel}
              onPress={next}
              translateLabel={translateCopy}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

function PrimaryButton({
  disabled,
  label,
  onPress,
  style,
  translateLabel = true,
}: {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  translateLabel?: boolean;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        style,
        disabled && styles.primaryButtonDisabled,
        pressed && styles.pressed,
      ]}
    >
      <Text translate={translateLabel} style={styles.primaryButtonText}>
        {label}
      </Text>
      <Ionicons color={colors.buttonText} name="arrow-forward" size={18} />
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  style,
}: {
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { styles } = useAuthTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondaryButton,
        styles.secondaryButtonFilled,
        style,
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={[styles.secondaryButtonText, styles.secondaryButtonFilledText]}>
        {label}
      </Text>
      <Ionicons color="#0A0A0A" name="log-in-outline" size={18} />
    </Pressable>
  );
}

/** Quiet coach entry — separate track from athlete onboarding. */
function CoachButton({ onPress }: { onPress: () => void }) {
  const { styles } = useAuthTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.coachTextLink, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel="Coach sign in"
    >
      <Text style={styles.coachTextLinkLabel}>I’m a coach</Text>
    </Pressable>
  );
}

function OptionRow({
  active,
  label,
  meter,
  onPress,
  sub,
  weekDots,
}: {
  active: boolean;
  label: string;
  meter?: number;
  onPress: () => void;
  sub: string;
  weekDots?: number;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <Pressable onPress={onPress} style={[styles.optionRow, active && styles.optionRowActive]}>
      {meter ? (
        <View style={styles.meter}>
          {[1, 2, 3].map((bar) => (
            <View key={bar} style={[styles.meterBar, { height: 9 + bar * 8 }, bar <= meter && styles.meterBarActive]} />
          ))}
        </View>
      ) : null}
      <View style={styles.optionCopy}>
        <Text style={styles.optionTitle}>{label}</Text>
        <Text style={styles.optionSub}>{sub}</Text>
      </View>
      {weekDots !== undefined ? (
        <View style={styles.weekDots}>
          {Array.from({ length: 7 }, (_, index) => (
            <View key={index} style={[styles.weekDot, index < weekDots && styles.weekDotActive]} />
          ))}
        </View>
      ) : (
        <View style={[styles.radio, active && styles.radioActive]}>
          {active ? <Ionicons color={colors.onAccent} name="checkmark" size={13} /> : null}
        </View>
      )}
    </Pressable>
  );
}

function AuthSettingToggle({
  accessibilityLabel,
  body,
  icon,
  onValueChange,
  title,
  value,
}: {
  accessibilityLabel: string;
  body?: string;
  icon: keyof typeof Ionicons.glyphMap;
  onValueChange: (value: boolean) => void;
  title: string;
  value: boolean;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <View style={styles.settingToggleRow}>
      <View style={styles.settingToggleLeading}>
        <View style={styles.settingToggleIcon}>
          <Ionicons color={colors.accent} name={icon} size={18} />
        </View>
        <View style={styles.settingToggleCopy}>
          <Text style={styles.settingToggleTitle}>{title}</Text>
          {body ? <Text style={styles.settingToggleBody}>{body}</Text> : null}
        </View>
      </View>
      <View style={styles.settingToggleSwitchWrap}>
        <Switch
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="switch"
          ios_backgroundColor={colors.track}
          onValueChange={onValueChange}
          thumbColor={value ? colors.switchThumb : "#FFFFFF"}
          trackColor={{
            false: colors.track,
            true: colors.accent,
          }}
          value={value}
        />
      </View>
    </View>
  );
}

function MeasurementUnitsToggle({
  onChange,
  unitSystem,
}: {
  onChange: (system: MeasurementUnitSystem) => void;
  unitSystem: MeasurementUnitSystem;
}) {
  const { colors, styles } = useAuthTheme();
  const isMetric = unitSystem === "metric";

  return (
    <View style={styles.unitsCard}>
      <View style={styles.unitsHeader}>
        <View style={styles.unitsLeading}>
          <View
            style={[
              styles.unitsIcon,
              isMetric ? styles.unitsIconActive : null,
            ]}
          >
            <Ionicons color={colors.accent} name="scale-outline" size={20} />
          </View>
          <View style={styles.unitsCopy}>
            <Text style={styles.unitsEyebrow}>Units</Text>
            <Text style={styles.unitsTitle}>{isMetric ? "Metric" : "Imperial"}</Text>
            <Text style={styles.unitsHint}>
              {isMetric
                ? "Kilograms and meters"
                : "Pounds and feet / inches"}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.unitsPreviewRow}>
        <UnitPreviewChip
          active={!isMetric}
          label="lb"
          onPress={() => onChange("imperial")}
        />
        <UnitPreviewChip
          active={!isMetric}
          label="ft · in"
          onPress={() => onChange("imperial")}
        />
        <View style={styles.unitsPreviewDivider} />
        <UnitPreviewChip
          active={isMetric}
          label="kg"
          onPress={() => onChange("metric")}
        />
        <UnitPreviewChip active={isMetric} label="m" onPress={() => onChange("metric")} />
      </View>
    </View>
  );
}

function UnitPreviewChip({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.unitsPreviewChip,
        active && styles.unitsPreviewChipActive,
        pressed ? styles.unitsPreviewChipPressed : null,
      ]}
    >
      <Text
        style={[
          styles.unitsPreviewChipText,
          active && styles.unitsPreviewChipTextActive,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function getProposedUsernameHint(
  raw: string,
  clean: string,
  isFormatValid: boolean,
  availability: "checking" | "available" | "taken" | "error" | null,
): string {
  if (!raw) {
    return "3-20 characters, letters / numbers / underscores.";
  }
  if (clean.length < 3) {
    return "Username is too short.";
  }
  if (clean.length > 20) {
    return "Username is too long.";
  }
  if (clean.startsWith("_") || clean.endsWith("_")) {
    return "Cannot start or end with an underscore.";
  }
  if (!isFormatValid) {
    return "Only letters, numbers, and underscores allowed.";
  }
  if (availability === "checking") {
    return "Checking availability…";
  }
  if (availability === "taken") {
    return "Already taken. Try a different handle.";
  }
  if (availability === "available") {
    return "Available.";
  }
  if (availability === "error") {
    return "Couldn't verify right now. We'll confirm at sign-up.";
  }
  return "Enter a username.";
}

// Weekly-frequency picker: a single segmented control you tap OR drag across.
// Dragging maps the touch x-position to the nearest segment so users can slide
// from 3 → 7 days in one gesture. Segments are pointer-transparent so the track
// stays the gesture target and locationX is always relative to it.
function DayFrequencySelector({
  value,
  options,
  onChange,
}: {
  value: number;
  options: readonly number[];
  onChange: (value: number) => void;
}) {
  const { styles } = useAuthTheme();
  const widthRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const valueRef = useRef(value);
  valueRef.current = value;

  const selectFromX = useCallback(
    (x: number) => {
      const width = widthRef.current;
      const count = optionsRef.current.length;
      if (width <= 0 || count === 0) {
        return;
      }
      const segment = width / count;
      const index = Math.max(
        0,
        Math.min(count - 1, Math.floor(x / segment)),
      );
      const next = optionsRef.current[index];
      if (next !== valueRef.current) {
        onChange(next);
      }
    },
    [onChange],
  );

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // Only hijack horizontal drags so a vertical swipe still scrolls the page.
      onMoveShouldSetPanResponder: (_evt, gesture) =>
        Math.abs(gesture.dx) > Math.abs(gesture.dy),
      onPanResponderGrant: (evt) => selectFromX(evt.nativeEvent.locationX),
      onPanResponderMove: (evt) => selectFromX(evt.nativeEvent.locationX),
    }),
  ).current;

  return (
    <View
      style={styles.daySelector}
      onLayout={(e) => {
        widthRef.current = e.nativeEvent.layout.width;
      }}
      {...responder.panHandlers}
    >
      {options.map((option) => {
        const active = option === value;
        return (
          <View
            key={option}
            pointerEvents="none"
            style={[styles.daySegment, active && styles.daySegmentActive]}
          >
            <Text
              translate={false}
              style={[styles.dayNumber, active && styles.dayNumberActive]}
            >
              {option}
            </Text>
            <Text
              translate={false}
              style={[styles.dayUnit, active && styles.dayUnitActive]}
            >
              days
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function StatInput({
  containerStyle,
  decimal = false,
  label,
  maxLength,
  onChange,
  placeholder,
  suffix,
  value,
}: {
  containerStyle?: object;
  decimal?: boolean;
  label: string;
  maxLength?: number;
  onChange: (value: string) => void;
  placeholder?: string;
  suffix: string;
  value: string;
}) {
  const { colors, styles } = useAuthTheme();
  const limit = maxLength ?? (decimal ? 6 : 5);
  return (
    <View style={[styles.statInputGroup, containerStyle]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.statInputShell}>
        <TextInput
          keyboardType={decimal ? "decimal-pad" : "number-pad"}
          maxLength={limit}
          onChangeText={(text) => {
            const sanitized = decimal
              ? text.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1")
              : text.replace(/[^0-9]/g, "");
            onChange(sanitized.slice(0, limit));
          }}
          placeholder={placeholder}
          placeholderTextColor={colors.inputPlaceholder}
          style={styles.statInput}
          value={value}
        />
        {suffix ? <Text style={styles.statSuffix}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

function Field({
  autoCapitalize = "none",
  autoComplete,
  autoCorrect = true,
  icon,
  keyboardAppearance,
  keyboardType,
  label,
  onChangeText,
  onFocus,
  passwordRules,
  placeholder,
  secureTextEntry = false,
  translatePlaceholder = false,
  value,
}: {
  autoCapitalize?: "none" | "words" | "sentences" | "characters";
  autoComplete?: "email" | "password" | "password-new" | "username";
  autoCorrect?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  keyboardAppearance?: "default" | "light" | "dark";
  keyboardType?: "phone-pad" | "email-address";
  label: string;
  onChangeText: (value: string) => void;
  onFocus?: () => void;
  passwordRules?: string;
  placeholder: string;
  secureTextEntry?: boolean;
  translatePlaceholder?: boolean;
  value: string;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.fieldShell}>
        <Ionicons color={colors.accent} name={icon} size={18} />
        <TextInput
          autoCapitalize={label === "Full Name" ? "words" : autoCapitalize}
          autoComplete={autoComplete}
          autoCorrect={autoCorrect}
          keyboardAppearance={keyboardAppearance}
          keyboardType={keyboardType}
          onChangeText={onChangeText}
          onFocus={onFocus}
          passwordRules={passwordRules}
          placeholder={placeholder}
          placeholderTextColor={colors.inputPlaceholder}
          secureTextEntry={secureTextEntry}
          style={styles.fieldInput}
          translatePlaceholder={translatePlaceholder}
          value={value}
        />
      </View>
    </View>
  );
}

function createAuthStyles(colors: AuthColors) {
  return StyleSheet.create({
  root: {
    backgroundColor: colors.isDark ? "#000000" : colors.background,
    flex: 1,
  },
  carousel: {
    backgroundColor: colors.isDark ? "#000000" : colors.background,
    flex: 1,
  },
  slide: {
    backgroundColor: colors.isDark ? "#000000" : colors.background,
    flex: 1,
  },
  welcome: {
    backgroundColor: "#000000",
    flex: 1,
    overflow: "hidden",
    paddingHorizontal: 26,
  },
  welcomeHeader: {
    alignItems: "center",
    paddingTop: 8,
    width: "100%",
  },
  welcomeBody: {
    flex: 1,
    minHeight: 0,
    width: "100%",
  },
  welcomeGroundSheet: {
    alignSelf: "stretch",
    backgroundColor: "transparent",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    flexShrink: 0,
    gap: 18,
    marginHorizontal: -26,
    marginTop: "auto",
    overflow: "hidden",
    paddingHorizontal: 26,
    paddingTop: 26,
  },
  welcomeGroundSheetCompact: {
    gap: 14,
    paddingTop: 22,
  },
  welcomeGroundSheetTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(8,8,10,0.42)",
  },
  welcomeHeroCopy: {
    gap: 6,
    width: "100%",
  },
  welcomeHeroHeadline: {
    color: "#FFFFFF",
    fontFamily: F.display,
    fontSize: 32,
    letterSpacing: -0.9,
    lineHeight: 36,
  },
  welcomeHeroHeadlineCompact: {
    fontSize: 28,
    lineHeight: 32,
  },
  welcomeHeroSub: {
    color: "rgba(255,248,245,0.72)",
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 20,
    width: "100%",
  },
  welcomeHeroSubCompact: {
    fontSize: 14,
    lineHeight: 18,
  },
  welcomePrimaryCta: {
    alignItems: "center",
    alignSelf: "stretch",
    backgroundColor: "#FFFFFF",
    borderRadius: 4,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 54,
    paddingHorizontal: 16,
    width: "100%",
  },
  welcomePrimaryCtaText: {
    color: "#0A0A0A",
    fontFamily: F.bold,
    fontSize: 16,
  },
  welcomeSecondaryCta: {
    alignItems: "center",
    alignSelf: "stretch",
    backgroundColor: "rgba(255,255,255,0.06)",
    borderColor: "rgba(255,255,245,0.22)",
    borderRadius: 4,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 16,
    width: "100%",
  },
  welcomeSecondaryCtaText: {
    color: "#FFF8F5",
    fontFamily: F.bold,
    fontSize: 15,
  },
  welcomeLoginLink: {
    alignItems: "center",
    alignSelf: "stretch",
    justifyContent: "center",
    minHeight: 36,
    paddingVertical: 2,
  },
  welcomeLoginLinkText: {
    color: "rgba(255,248,245,0.62)",
    fontFamily: F.medium,
    fontSize: 13,
    textAlign: "center",
  },
  welcomeLoginLinkAccent: {
    color: "#FFF8F5",
    fontFamily: F.bold,
  },
  wordmarkRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 9,
    justifyContent: "center",
  },
  wordmarkLogo: {
    width: 28,
    height: 28,
  },
  wordmarkLogoCompact: {
    width: 24,
    height: 24,
  },
  wordmark: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 24,
    letterSpacing: -0.5,
    lineHeight: 28,
  },
  wordmarkCompact: {
    fontSize: 21,
    lineHeight: 24,
  },
  wordmarkAccent: {
    color: colors.accent,
    fontFamily: F.black,
  },
  welcomeHeadline: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 28,
    letterSpacing: -0.6,
    lineHeight: 32,
    textAlign: "left",
    width: "100%",
  },
  welcomeHeadlineCompact: {
    fontSize: 26,
    letterSpacing: -0.5,
    lineHeight: 30,
  },
  welcomeSubBlock: {
    gap: 4,
    maxWidth: 320,
    width: "100%",
  },
  welcomeSubBlockCompact: {
    gap: 2,
  },
  welcomeSub: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
    width: "100%",
  },
  welcomeSubCompact: {
    fontSize: 14,
    lineHeight: 20,
  },
  welcomeAccent: {
    color: colors.accent,
    fontFamily: F.display,
  },
  bodyText: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "left",
  },
  ctaSheet: {
    backgroundColor: colors.isDark ? "#151517" : colors.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    flexShrink: 0,
    marginHorizontal: -26,
    marginTop: "auto",
    paddingHorizontal: 26,
    paddingTop: 18,
  },
  ctaSheetCompact: {
    paddingTop: 14,
  },
  bottomStack: {
    flexShrink: 0,
    gap: 8,
  },
  bottomStackCompact: {
    gap: 6,
  },
  welcomeCtaRow: {
    flexDirection: "row",
    gap: 8,
  },
  welcomeCtaCol: {
    flex: 1,
  },
  secondaryFullButton: {
    alignItems: "center",
    alignSelf: "stretch",
    backgroundColor: "#FFFFFF",
    borderColor: colors.isDark ? "transparent" : colors.border,
    borderRadius: 4,
    borderWidth: colors.isDark ? 0 : 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 16,
    width: "100%",
  },
  secondaryFullButtonText: {
    color: "#0A0A0A",
    fontFamily: F.bold,
    fontSize: 15,
  },
  coachTextLink: {
    alignItems: "center",
    alignSelf: "stretch",
    justifyContent: "center",
    minHeight: 40,
    paddingVertical: 4,
  },
  coachTextLinkLabel: {
    color: "rgba(255,248,245,0.72)",
    fontFamily: F.medium,
    fontSize: 14,
  },
  themeModalRoot: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  themeModalBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  themeModalBlur: {
    ...StyleSheet.absoluteFillObject,
  },
  themeModalTint: {
    ...StyleSheet.absoluteFillObject,
  },
  themeModalCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    gap: 16,
    padding: 22,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: colors.isDark ? 0.35 : 0.12,
    shadowRadius: 28,
  },
  themeModalTitle: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 30,
    letterSpacing: -0.5,
    lineHeight: 34,
  },
  themeModalBody: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
  },
  themeModalContinueButton: {
    alignSelf: "stretch",
    flex: 0,
    marginTop: 4,
  },
  secondaryButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 50,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.isDark ? "rgba(255,255,255,0.12)" : colors.border,
    backgroundColor: "transparent",
    paddingHorizontal: 16,
  },
  secondaryButtonText: {
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 15,
  },
  secondaryButtonFilled: {
    backgroundColor: "#FFFFFF",
    borderColor: colors.isDark ? "transparent" : colors.border,
    borderWidth: colors.isDark ? 0 : 1,
  },
  secondaryButtonFilledText: {
    color: "#0A0A0A",
  },
  stepSlide: {
    backgroundColor: "transparent",
    flex: 1,
    gap: 12,
    paddingHorizontal: 22,
    position: "relative",
  },
  stepSlideCompact: {
    gap: 8,
  },
  stepSlideTight: {
    gap: 6,
  },
  progressShell: {
    gap: 6,
  },
  progressEyebrowRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  progressText: {
    color: colors.accent,
    fontFamily: MONO,
    fontSize: 11,
    letterSpacing: 1.2,
    lineHeight: 16,
  },
  progressCount: {
    color: colors.textMuted,
    fontFamily: MONO,
    fontSize: 11,
    letterSpacing: 1,
    lineHeight: 16,
  },
  progressTrack: {
    height: 2,
    borderRadius: 0,
    backgroundColor: colors.isDark ? "rgba(255,255,255,0.10)" : colors.surfaceMuted,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 0,
    backgroundColor: colors.accent,
  },
  stepHeader: {
    gap: 6,
  },
  signupIntroHeader: {
    gap: 8,
  },
  stepTitle: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 29,
    letterSpacing: -0.8,
    lineHeight: 33,
    textAlign: "left",
  },
  stepTitleTight: {
    fontSize: 25,
    letterSpacing: -0.5,
    lineHeight: 29,
  },
  stepSubtitleTight: {
    fontSize: 13,
    lineHeight: 18,
  },
  stepBody: {
    flex: 1,
    justifyContent: "center",
  },
  stepBodyCompact: {
    alignItems: "center",
    justifyContent: "flex-start",
  },
  stepBodyScroll: {
    flex: 1,
    minHeight: 0,
  },
  stepBodyScrollContent: {
    flexGrow: 1,
    gap: 12,
    justifyContent: "center",
    paddingBottom: 6,
    paddingTop: 2,
  },
  stepBodyScrollContentCompact: {
    justifyContent: "flex-start",
  },
  stepBodyScrollContentFill: {
    flex: 1,
    minHeight: 0,
  },
  stepBodyScrollContentCentered: {
    justifyContent: "center",
  },
  milestoneBodyScrollContent: {
    flexGrow: 1,
    gap: 16,
    justifyContent: "flex-start",
    paddingBottom: 8,
    paddingTop: 8,
  },
  milestoneBodyScrollContentCentered: {
    alignItems: "stretch",
    flexGrow: 1,
    justifyContent: "center",
    paddingBottom: 12,
  },
  milestoneSummary: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 16,
    lineHeight: 24,
  },
  milestoneSummaryAccent: {
    color: colors.accent,
    fontFamily: F.bold,
  },
  milestoneBulletList: {
    gap: 10,
  },
  milestoneSimpleBullet: {
    color: colors.textSecondary,
    fontFamily: F.regular,
    fontSize: 15,
    lineHeight: 22,
  },
  communityProofCard: {
    alignSelf: "stretch",
    backgroundColor: colors.isDark
      ? "rgba(255, 255, 255, 0.08)"
      : colors.surfaceMuted,
    borderRadius: 22,
    gap: 12,
    overflow: "hidden",
    paddingHorizontal: 20,
    paddingVertical: 18,
    width: "100%",
  },
  communityProofTop: {
    gap: 8,
    width: "100%",
  },
  communityProofBrandRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  communityProofLogo: {
    height: 22,
    width: 22,
  },
  communityProofBrand: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 13,
    letterSpacing: 0.2,
  },
  communityProofCount: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 40,
    letterSpacing: -1.2,
    lineHeight: 44,
    marginTop: 2,
    textAlign: "center",
  },
  communityProofCaption: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  communityProofDivider: {
    backgroundColor: colors.isDark
      ? "rgba(255, 255, 255, 0.08)"
      : colors.border,
    height: 1,
    marginVertical: 4,
  },
  communityProofSummary: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 14,
    lineHeight: 20,
  },
  communityProofBullets: {
    gap: 6,
  },
  communityProofBullet: {
    color: colors.textMuted,
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  communityProofStreaks: {
    backgroundColor: colors.isDark
      ? "rgba(0, 0, 0, 0.28)"
      : "rgba(22, 40, 103, 0.04)",
    borderColor: colors.isDark
      ? "rgba(255, 255, 255, 0.08)"
      : colors.border,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    width: "100%",
  },
  communityProofStreakHeader: {
    gap: 2,
    paddingBottom: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  communityProofStreakEyebrow: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1,
  },
  communityProofStreakLove: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 16,
  },
  communityProofStreakRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  communityProofStreakRowBorder: {
    borderTopColor: colors.isDark
      ? "rgba(255, 255, 255, 0.06)"
      : colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  communityProofStreakAvatar: {
    borderRadius: 15,
    height: 30,
    width: 30,
  },
  communityProofStreakAvatarFallback: {
    alignItems: "center",
    backgroundColor: colors.isDark
      ? "rgba(255, 111, 34, 0.18)"
      : colors.accentSoft,
    borderRadius: 15,
    height: 30,
    justifyContent: "center",
    width: 30,
  },
  communityProofStreakAvatarInitial: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 12,
  },
  communityProofStreakCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  communityProofStreakName: {
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 13,
  },
  communityProofStreakMeta: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 11,
  },
  communityProofStreakBadge: {
    alignItems: "center",
    backgroundColor: colors.isDark
      ? "rgba(255, 111, 34, 0.14)"
      : colors.accentSoft,
    borderRadius: 999,
    flexDirection: "row",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  communityProofStreakDays: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 12,
  },
  profileAssembly: {
    gap: 16,
  },
  profileAssemblyRingTrack: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 999,
    height: 6,
    overflow: "hidden",
    width: "100%",
  },
  profileAssemblyRingFill: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    height: 6,
  },
  profileAssemblyRingLabel: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 11,
    letterSpacing: 1.2,
    textAlign: "center",
    textTransform: "uppercase",
  },
  profileAssemblyCards: {
    marginTop: 8,
  },
  profileAssemblyCard: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 2,
  },
  profileAssemblyCardDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  profileAssemblyCardCopy: {
    flex: 1,
    gap: 2,
  },
  profileAssemblyCardEyebrow: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 10,
    letterSpacing: 1.1,
    textTransform: "uppercase",
  },
  profileAssemblyCardValue: {
    color: colors.text,
    fontFamily: F.medium,
    fontSize: 15,
    letterSpacing: -0.2,
    lineHeight: 20,
  },
  footer: {
    flexDirection: "row",
    gap: 10,
  },
  backButton: {
    width: 52,
    height: 52,
    borderRadius: 4,
    borderColor: colors.isDark ? "rgba(255,255,255,0.10)" : colors.border,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  primaryButton: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 4,
    flex: 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 22,
  },
  primaryButtonDisabled: {
    opacity: 0.4,
  },
  primaryButtonText: {
    color: colors.buttonText,
    fontFamily: F.black,
    fontSize: 16,
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
  birthDateCard: {
    gap: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 13,
  },
  birthDateRow: {
    flexDirection: "row",
    gap: 10,
  },
  birthDateFieldMonth: {
    flex: 1,
    minWidth: 0,
  },
  birthDateFieldDay: {
    flex: 1,
    minWidth: 0,
  },
  birthDateFieldYear: {
    flex: 1.35,
    minWidth: 0,
  },
  ageMetricRow: {
    alignItems: "center",
    borderTopColor: colors.isDark ? "rgba(255,255,255,0.06)" : colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 4,
    paddingTop: 12,
  },
  ageMetricValue: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 28,
    lineHeight: 32,
  },
  ageMetricHint: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 16,
  },
  mutedCaps: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.4,
    textTransform: "uppercase",
  },
  languageList: {
    gap: 10,
    paddingBottom: 10,
  },
  languageRow: {
    minHeight: 68,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  languageRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  languageCopy: {
    flex: 1,
    gap: 2,
  },
  languageNative: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 17,
    lineHeight: 22,
  },
  languageEnglish: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 12,
    lineHeight: 17,
  },
  languageCheck: {
    width: 28,
    height: 28,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  languageCheckActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  languageStatusText: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 4,
    textAlign: "center",
  },
  languageLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    backgroundColor: colors.isDark
      ? "rgba(0, 0, 0, 0.42)"
      : "rgba(246, 247, 252, 0.52)",
    justifyContent: "center",
    paddingHorizontal: 24,
    zIndex: 20,
  },
  languageLoadingCard: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    gap: 12,
    justifyContent: "center",
    minHeight: 126,
    paddingHorizontal: 22,
    paddingVertical: 20,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: colors.isDark ? 0.34 : 0.16,
    shadowRadius: 28,
    width: "78%",
  },
  languageLoadingText: {
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 14,
    lineHeight: 19,
    textAlign: "center",
  },
  languageErrorText: {
    color: colors.error,
    fontFamily: F.bold,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 4,
    textAlign: "center",
  },
  optionList: {
    gap: 10,
  },
  optionRow: {
    minHeight: 58,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
  },
  optionRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  sexOptionRow: {
    alignItems: "center",
    backgroundColor: colors.isDark ? "rgba(255,255,255,0.08)" : colors.surface,
    borderColor: colors.isDark ? "rgba(255,255,255,0.22)" : colors.borderStrong,
    borderRadius: 14,
    borderWidth: 1.5,
    flexDirection: "row",
    gap: 14,
    minHeight: 78,
    paddingHorizontal: 18,
    paddingVertical: 18,
  },
  sexOptionRowActive: {
    backgroundColor: colors.isDark
      ? "rgba(255,255,255,0.12)"
      : colors.accentSoft,
    borderColor: colors.accent,
  },
  sexOptionCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  sexOptionLabel: {
    color: colors.text,
    fontFamily: F.semiBold,
    fontSize: 18,
    lineHeight: 24,
  },
  sexOptionLabelActive: {
    color: colors.text,
  },
  sexOptionSub: {
    color: colors.textSecondary,
    fontFamily: F.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  sexRadio: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.isDark ? "rgba(255,255,255,0.35)" : colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  optionCopy: {
    flex: 1,
    gap: 3,
  },
  optionTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 16,
    lineHeight: 21,
  },
  optionSub: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 12,
    lineHeight: 17,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  radioActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  meter: {
    width: 42,
    height: 42,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    flexDirection: "row",
    gap: 4,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingBottom: 8,
  },
  meterBar: {
    width: 6,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  meterBarActive: {
    backgroundColor: colors.accent,
  },
  weekDots: {
    flexDirection: "row",
    gap: 4,
  },
  weekDot: {
    width: 8,
    height: 8,
    borderRadius: 3,
    backgroundColor: colors.border,
  },
  weekDotActive: {
    backgroundColor: colors.accent,
  },
  exerciseRow: {
    alignSelf: "stretch",
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    padding: 10,
  },
  exerciseIndex: {
    width: 22,
    color: colors.accent,
    fontFamily: F.black,
  },
  exerciseName: {
    flex: 1,
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 13,
  },
  exerciseMeta: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 11,
  },
  goalGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  daySelector: {
    flexDirection: "row",
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 4,
    gap: 4,
  },
  daySegment: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 4,
    backgroundColor: "transparent",
  },
  daySegmentActive: {
    backgroundColor: colors.accent,
  },
  dayNumber: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 20,
    lineHeight: 24,
  },
  dayNumberActive: {
    color: colors.onAccent,
  },
  dayUnit: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginTop: 2,
  },
  dayUnitActive: {
    color: colors.onAccent,
  },
  daySelectorSub: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  goalChip: {
    width: "48%",
    minHeight: 50,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    padding: 11,
  },
  goalChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  goalText: {
    flex: 1,
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 13,
    lineHeight: 17,
  },
  goalTextActive: {
    color: colors.onAccent,
  },
  statsCard: {
    gap: 12,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
  },
  measurementsStack: {
    gap: 12,
  },
  settingToggleRow: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  settingToggleLeading: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
    paddingRight: 8,
  },
  settingToggleIcon: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  settingToggleCopy: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  settingToggleSwitchWrap: {
    flexShrink: 0,
    justifyContent: "center",
    paddingLeft: 4,
  },
  settingToggleTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 15,
    lineHeight: 20,
  },
  settingToggleBody: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
  },
  unitsCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    gap: 14,
    padding: 16,
  },
  unitsHeader: {
    alignItems: "center",
    flexDirection: "row",
  },
  unitsLeading: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
    paddingRight: 10,
  },
  unitsIcon: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  unitsIconActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
  },
  unitsCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  unitsEyebrow: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.6,
    textTransform: "uppercase",
  },
  unitsTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 17,
    lineHeight: 22,
  },
  unitsHint: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  unitsPreviewRow: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 4,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  unitsPreviewChip: {
    alignItems: "center",
    borderRadius: 999,
    flex: 1,
    justifyContent: "center",
    minHeight: 32,
    opacity: 0.45,
    paddingHorizontal: 8,
  },
  unitsPreviewChipActive: {
    backgroundColor: colors.surface,
    borderColor: colors.accentBorder,
    borderWidth: 1,
    opacity: 1,
  },
  unitsPreviewChipPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.98 }],
  },
  unitsPreviewChipText: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  unitsPreviewChipTextActive: {
    color: colors.accent,
  },
  unitsPreviewDivider: {
    backgroundColor: colors.border,
    height: 22,
    width: 1,
  },
  fieldGrid: {
    flexDirection: "row",
    gap: 14,
  },
  statInputGroup: {
    flex: 1,
    gap: 8,
    minWidth: 0,
  },
  usernameCard: {
    gap: 10,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 14,
  },
  usernameInputShell: {
    minHeight: 50,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    gap: 8,
  },
  usernameAtSign: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 18,
  },
  usernameInput: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 18,
    lineHeight: 24,
    paddingVertical: 10,
  },
  usernameHint: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 12,
    letterSpacing: 0.4,
  },
  usernameHintValid: {
    color: colors.success,
  },
  usernameHintError: {
    color: colors.error,
  },
  fieldLabel: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.6,
    textTransform: "uppercase",
  },
  statInputShell: {
    minHeight: 46,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  statInput: {
    flex: 1,
    color: colors.text,
    fontFamily: F.black,
    fontSize: 17,
    paddingVertical: 9,
  },
  statSuffix: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 11,
    textTransform: "uppercase",
  },
  tryPhoneShell: {
    alignSelf: "center",
    aspectRatio: 300 / 500,
    backgroundColor: "#070707",
    borderColor: colors.border,
    borderRadius: 38,
    borderWidth: 1,
    flexShrink: 1,
    height: "100%",
    maxHeight: 500,
    maxWidth: 300,
    padding: 6,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.45,
    shadowRadius: 28,
  },
  tryPhoneScreen: {
    backgroundColor: "#000000",
    borderRadius: 32,
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
  },
  tiktokVideo: {
    ...StyleSheet.absoluteFillObject,
  },
  tiktokScrim: {
    ...StyleSheet.absoluteFillObject,
  },
  tiktokStatus: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    left: "6%",
    position: "absolute",
    right: "6%",
    top: "2.6%",
    zIndex: 2,
  },
  tiktokTime: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 15,
  },
  tiktokStatusIcons: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
  },
  tiktokTabs: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    left: "5.5%",
    position: "absolute",
    right: "4.5%",
    top: "9.4%",
    zIndex: 2,
  },
  tiktokTabMuted: {
    color: "rgba(255, 255, 255, 0.72)",
    fontFamily: F.black,
    fontSize: 13,
  },
  tiktokTabActiveWrap: {
    alignItems: "center",
    gap: 5,
  },
  tiktokTabActive: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 14,
  },
  tiktokTabUnderline: {
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    height: 2,
    width: 28,
  },
  tiktokSideRail: {
    alignItems: "center",
    gap: 13,
    position: "absolute",
    right: "3.5%",
    top: "31%",
    zIndex: 5,
  },
  tiktokSideRailTight: {
    gap: 7,
  },
  tiktokAvatar: {
    alignItems: "center",
    backgroundColor: "#111111",
    borderColor: colors.accent,
    borderRadius: 999,
    borderWidth: 3,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  tiktokAvatarTight: {
    height: 40,
    width: 40,
  },
  tiktokAvatarText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 22,
  },
  tiktokAvatarTextTight: {
    fontSize: 18,
  },
  tiktokAvatarPlus: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 999,
    bottom: -9,
    height: 22,
    justifyContent: "center",
    position: "absolute",
    width: 22,
  },
  tiktokAvatarPlusTight: {
    bottom: -7,
    height: 19,
    width: 19,
  },
  tiktokAction: {
    alignItems: "center",
    gap: 2,
    minWidth: 52,
  },
  tiktokShareAction: {
    borderColor: "transparent",
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 5,
  },
  tiktokShareActionPrompt: {
    backgroundColor: colors.accentMedium,
    borderColor: colors.accent,
  },
  tiktokActionText: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 10,
    textShadowColor: "rgba(0, 0, 0, 0.55)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  tiktokActionTextTight: {
    fontSize: 9,
  },
  tiktokCaption: {
    bottom: "10.8%",
    gap: 4,
    left: "5.5%",
    position: "absolute",
    right: "27%",
    zIndex: 2,
  },
  tiktokCreator: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 15,
  },
  tiktokCaptionText: {
    color: "#FFFFFF",
    fontFamily: F.bold,
    fontSize: 13,
    lineHeight: 17,
  },
  tiktokBottomNav: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    borderTopWidth: 1,
    bottom: 0,
    flexDirection: "row",
    height: "9.6%",
    justifyContent: "space-around",
    left: 0,
    minHeight: 44,
    paddingHorizontal: 8,
    position: "absolute",
    right: 0,
    zIndex: 2,
  },
  tiktokNavItem: {
    alignItems: "center",
    gap: 1,
    width: 45,
  },
  tiktokNavText: {
    color: "rgba(255, 255, 255, 0.72)",
    fontFamily: F.bold,
    fontSize: 9,
  },
  tiktokNavTextActive: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 9,
  },
  tiktokPostButton: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: colors.accent,
    borderRadius: 10,
    borderRightWidth: 3,
    borderLeftColor: colors.accent,
    borderLeftWidth: 3,
    height: 31,
    justifyContent: "center",
    width: 44,
  },
  tapShareCallout: {
    backgroundColor: "rgba(8, 8, 8, 0.78)",
    borderColor: colors.accentBorderStrong,
    borderRadius: 4,
    borderWidth: 1,
    maxWidth: "46%",
    paddingHorizontal: 12,
    paddingVertical: 9,
    position: "absolute",
    right: "23%",
    top: "62%",
    width: "46%",
    zIndex: 4,
  },
  tapShareCalloutTight: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    right: "28%",
    top: "58%",
    width: "42%",
  },
  tapShareTitle: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 12,
    textTransform: "uppercase",
  },
  tapShareBody: {
    color: "#FFFFFF",
    fontFamily: F.bold,
    fontSize: 11,
    lineHeight: 14,
  },
  tiktokShareSheet: {
    backgroundColor: "#1B1B1D",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    bottom: 0,
    gap: 7,
    left: 0,
    paddingBottom: 14,
    paddingHorizontal: 16,
    paddingTop: 6,
    position: "absolute",
    right: 0,
    zIndex: 6,
  },
  shareSheetHandle: {
    alignSelf: "center",
    backgroundColor: "#404043",
    borderRadius: 999,
    height: 4,
    marginBottom: -2,
    width: 42,
  },
  shareSheetHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: -2,
  },
  shareSheetTitle: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 18,
  },
  shareContactRow: {
    flexDirection: "row",
    gap: 11,
    marginTop: -2,
  },
  shareContact: {
    alignItems: "center",
    flex: 1,
    gap: 5,
  },
  shareContactAvatar: {
    alignItems: "center",
    backgroundColor: "#37373A",
    borderRadius: 999,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  shareContactInitial: {
    color: "#FFFFFF",
    fontFamily: F.black,
    fontSize: 15,
  },
  shareContactName: {
    color: "#E8E8E8",
    fontFamily: F.medium,
    fontSize: 10,
    maxWidth: 56,
  },
  shareAppRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: -2,
  },
  shareAppButton: {
    alignItems: "center",
    flex: 1,
    gap: 5,
  },
  shareAppIcon: {
    alignItems: "center",
    borderRadius: 999,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  shareAppText: {
    color: "#E8E8E8",
    fontFamily: F.medium,
    fontSize: 10,
    lineHeight: 12,
    minHeight: 16,
    textAlign: "center",
  },
  fitfoShareButton: {
    alignItems: "center",
    flex: 1,
    gap: 5,
  },
  fitfoShareIcon: {
    alignItems: "center",
    backgroundColor: "#050505",
    borderRadius: 999,
    height: 52,
    justifyContent: "center",
    overflow: "hidden",
    width: 52,
  },
  fitfoShareLogoImage: {
    height: 52,
    width: 52,
  },
  fitfoShareText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 11,
  },
  fitfoPrompt: {
    color: "rgba(255, 255, 255, 0.72)",
    fontFamily: F.bold,
    fontSize: 12,
    textAlign: "center",
  },
  importBadge: {
    width: 64,
    height: 64,
    borderRadius: 4,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  importOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.68)",
    justifyContent: "center",
    zIndex: 8,
  },
  importModal: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.accentBorder,
    borderRadius: 4,
    borderWidth: 1,
    gap: 10,
    padding: 18,
    width: "78%",
  },
  importTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 19,
    textAlign: "center",
  },
  importBody: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
  importPulseRow: {
    flexDirection: "row",
    gap: 6,
    paddingTop: 2,
  },
  importPulseDot: {
    backgroundColor: colors.border,
    borderRadius: 999,
    height: 7,
    width: 7,
  },
  importPulseDotHot: {
    backgroundColor: colors.accent,
    width: 20,
  },
  importedWorkoutSheet: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.stepBackground,
    gap: 8,
    paddingBottom: 12,
    paddingHorizontal: 14,
    paddingTop: 12,
    position: "absolute",
    zIndex: 7,
  },
  importedTopBar: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  importedRoundButton: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 999,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  importedCoachButton: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.32,
    shadowRadius: 14,
  },
  importedLogo: {
    borderRadius: 10,
    height: 34,
    width: 34,
  },
  importedWorkoutContent: {
    flex: 1,
    gap: 7,
  },
  importedHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  importedKicker: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 9,
    letterSpacing: 1.8,
    textTransform: "uppercase",
  },
  importedStatusPill: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 999,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  importedStatusText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 9,
  },
  importedTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 24,
    lineHeight: 27,
  },
  importedSubtitle: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 10,
    lineHeight: 13,
  },
  originalReelPill: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  originalReelText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
  },
  importedTimerCard: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 4,
    gap: 2,
    marginTop: 2,
    paddingVertical: 9,
  },
  importedTimerLabel: {
    color: colors.onAccent,
    fontFamily: F.black,
    fontSize: 9,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  importedTimerValue: {
    color: colors.onAccent,
    fontFamily: F.black,
    fontSize: 30,
    lineHeight: 34,
  },
  importedTimerMeta: {
    color: colors.onAccent,
    fontFamily: F.bold,
    fontSize: 10,
  },
  importedExerciseList: {
    paddingBottom: 8,
    gap: 8,
  },
  importedExerciseScroll: {
    flex: 1,
    minHeight: 96,
  },
  importedExerciseCard: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    flexDirection: "row",
    gap: 9,
    minHeight: 51,
    paddingHorizontal: 10,
  },
  importedExerciseIcon: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 4,
    height: 35,
    justifyContent: "center",
    width: 35,
  },
  importedExerciseCopy: {
    flex: 1,
    gap: 2,
  },
  importedExerciseName: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 14,
    lineHeight: 18,
  },
  importedExerciseSub: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 10,
  },
  importedSetPill: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 999,
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
    overflow: "hidden",
    paddingHorizontal: 7,
    paddingVertical: 5,
  },
  importedTrash: {
    alignItems: "center",
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorderStrong,
    borderRadius: 999,
    borderWidth: 1,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  tryAgainButton: {
    alignItems: "center",
    alignSelf: "stretch",
    backgroundColor: colors.accent,
    borderRadius: 999,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    marginTop: 2,
    minHeight: 40,
  },
  tryAgainText: {
    color: colors.onAccent,
    fontFamily: F.black,
    fontSize: 16,
  },
  featureCard: {
    gap: 14,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 18,
  },
  coachPreviewCard: {
    alignSelf: "stretch",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    overflow: "hidden",
  },
  coachPreviewMapSection: {
    gap: 7,
    paddingBottom: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  coachPreviewSectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  coachPreviewEyebrowRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  coachPreviewEyebrow: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 1.6,
    textTransform: "uppercase",
  },
  coachPreviewLiveDot: {
    alignItems: "center",
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  coachPreviewLiveDotInner: {
    backgroundColor: colors.success,
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  coachPreviewLiveText: {
    color: colors.textSecondary,
    fontFamily: F.bold,
    fontSize: 9,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  coachPreviewMapRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  coachPreviewBodyColumn: {
    alignItems: "center",
    justifyContent: "center",
  },
  coachPreviewMusclesColumn: {
    flex: 1,
    gap: 5,
    minWidth: 0,
  },
  coachPreviewMuscleRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  coachPreviewMuscleDot: {
    borderRadius: 999,
    height: 7,
    width: 7,
  },
  coachPreviewMuscleLabel: {
    color: colors.text,
    flex: 1,
    fontFamily: F.bold,
    fontSize: 12,
  },
  coachPreviewMuscleDetail: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 11,
  },
  coachPreviewFreshRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    marginTop: 4,
  },
  coachPreviewFreshText: {
    color: colors.textSecondary,
    flex: 1,
    fontFamily: F.medium,
    fontSize: 11,
    lineHeight: 14,
  },
  coachPreviewDivider: {
    backgroundColor: colors.border,
    height: 1,
    marginHorizontal: 14,
  },
  coachPreviewChatSection: {
    gap: 7,
    paddingBottom: 12,
    paddingHorizontal: 14,
    paddingTop: 9,
  },
  coachPreviewStatusDot: {
    backgroundColor: colors.success,
    borderRadius: 999,
    height: 7,
    width: 7,
  },
  coachPreviewChatTitle: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 13,
    letterSpacing: -0.1,
  },
  coachPreviewChatHint: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 10,
  },
  coachPreviewMessages: {
    gap: 6,
  },
  coachPreviewUserRow: {
    alignItems: "flex-end",
  },
  coachPreviewUserBubble: {
    backgroundColor: colors.accent,
    borderRadius: 4,
    borderTopRightRadius: 5,
    maxWidth: "88%",
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  coachPreviewUserText: {
    color: colors.onAccent,
    fontFamily: F.bold,
    fontSize: 12,
    lineHeight: 16,
  },
  coachPreviewAssistantRow: {
    alignItems: "flex-start",
  },
  coachPreviewAssistantBubble: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 4,
    borderTopLeftRadius: 5,
    maxWidth: "94%",
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  coachPreviewAssistantText: {
    color: colors.text,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 16,
  },
  coachPreviewAssistantBold: {
    color: colors.text,
    fontFamily: F.black,
  },
  coachPreviewCitation: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 11,
  },
  programCard: {
    alignSelf: "stretch",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    overflow: "hidden",
    paddingBottom: 12,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  programHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  programEyebrowRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  programEyebrow: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 1.6,
    textTransform: "uppercase",
  },
  programWeekBadge: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  programWeekBadgeText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 0.4,
  },
  programSplit: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 17,
    lineHeight: 21,
    marginTop: 8,
  },
  programMeta: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  programProgressTrack: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 999,
    height: 4,
    marginTop: 10,
    overflow: "hidden",
  },
  programProgressFill: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    height: "100%",
  },
  programInnerDivider: {
    backgroundColor: colors.border,
    height: 1,
    marginTop: 12,
  },
  programCalendarHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 10,
  },
  programCalendarCaps: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: "uppercase",
  },
  programLegendRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  programLegendItem: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
  },
  programLegendDot: {
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  programLegendDotRest: {
    backgroundColor: colors.border,
  },
  programLegendText: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 10,
  },
  programWeekRow: {
    flexDirection: "row",
    gap: 4,
    marginTop: 8,
  },
  programDay: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: 4,
    borderWidth: 1,
    flex: 1,
    gap: 2,
    minHeight: 58,
    paddingHorizontal: 2,
    paddingVertical: 7,
  },
  programDayDone: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
  },
  programDayToday: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  programDayRest: {
    backgroundColor: "transparent",
    borderColor: colors.border,
    borderStyle: "dashed",
  },
  programDayLetter: {
    color: colors.textMuted,
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  programDayLetterDone: {
    color: colors.accent,
  },
  programDayLetterToday: {
    color: colors.onAccent,
  },
  programDayWorkout: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 11,
    lineHeight: 13,
  },
  programDayWorkoutDone: {
    color: colors.accent,
  },
  programDayWorkoutToday: {
    color: colors.onAccent,
  },
  programDayRestText: {
    color: colors.textMuted,
    fontFamily: F.black,
    fontSize: 12,
    lineHeight: 13,
  },
  programDayCheck: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 999,
    height: 14,
    justifyContent: "center",
    marginTop: 1,
    width: 14,
  },
  programTodayCard: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 4,
    flexDirection: "row",
    gap: 11,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  programTodayIcon: {
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.22)",
    borderRadius: 10,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  programTodayCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  programTodayKicker: {
    color: colors.onAccent,
    fontFamily: F.black,
    fontSize: 9,
    letterSpacing: 1.2,
    opacity: 0.85,
    textTransform: "uppercase",
  },
  programTodayTitle: {
    color: colors.onAccent,
    fontFamily: F.black,
    fontSize: 14,
    lineHeight: 18,
  },
  programTodayMeta: {
    color: colors.onAccent,
    fontFamily: F.bold,
    fontSize: 11,
    opacity: 0.88,
  },
  programTodayBadge: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: 999,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  programTodayBadgeText: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 9,
    letterSpacing: 0.3,
  },
  calendarRow: {
    flexDirection: "row",
    gap: 6,
  },
  calendarDay: {
    flex: 1,
    minHeight: 62,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceMuted,
  },
  calendarDayTight: {
    minHeight: 50,
    borderRadius: 4,
  },
  calendarDayActive: {
    backgroundColor: colors.accent,
  },
  calendarText: {
    color: colors.textSecondary,
    fontFamily: F.black,
    fontSize: 10,
  },
  calendarDate: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 18,
    marginTop: 2,
  },
  calendarTextActive: {
    color: colors.onAccent,
  },
  eventCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 4,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    padding: 14,
  },
  eventBadge: {
    color: colors.accent,
    fontFamily: F.black,
    fontSize: 10,
    letterSpacing: 1,
  },
  statCards: {
    flexDirection: "row",
    gap: 10,
  },
  smallStat: {
    flex: 1,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    padding: 16,
  },
  smallStatValue: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 34,
    marginTop: 6,
  },
  orangeText: {
    color: colors.accent,
  },
  chart: {
    height: 110,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 7,
    borderRadius: 4,
    backgroundColor: colors.surfaceMuted,
    padding: 16,
  },
  chartBar: {
    flex: 1,
    borderRadius: 5,
    backgroundColor: colors.border,
  },
  chartBarHot: {
    backgroundColor: colors.accent,
  },
  authSlideKeyboardRoot: {
    flex: 1,
  },
  signupIntroOuter: {
    backgroundColor: colors.isDark ? "#000000" : colors.background,
    flex: 1,
  },
  signupIntroSlide: {
    backgroundColor: "transparent",
    flex: 1,
  },
  signupIntroInner: {
    flex: 1,
    gap: 16,
    paddingHorizontal: 28,
  },
  signupIntroLogoHeader: {
    alignItems: "center",
    marginBottom: 4,
    marginTop: 24,
  },
  signupIntroLogo: {
    height: 32,
    width: 32,
  },
  signupIntroBlock: {
    gap: 12,
  },
  signupIntroLead: {
    gap: 8,
  },
  signupIntroPhone: {
    color: colors.text,
    fontFamily: MONO,
    fontSize: 14,
    letterSpacing: 0.2,
    lineHeight: 20,
  },
  signupIntroPhoneChip: {
    alignSelf: "flex-start",
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorder,
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  signupIntroSteps: {
    gap: 12,
    paddingTop: 8,
  },
  signupIntroStepsLabel: {
    color: colors.textMuted,
    fontFamily: MONO,
    fontSize: 11,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  signupIntroStepRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  signupIntroStepDot: {
    backgroundColor: colors.accent,
    borderRadius: 999,
    height: 5,
    width: 5,
  },
  signupIntroStepText: {
    color: colors.textSecondary,
    flex: 1,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
  },
  authSlideScroll: {
    backgroundColor: "transparent",
    flex: 1,
  },
  authSlideScrollContent: {
    flexGrow: 1,
    paddingBottom: 36,
    paddingHorizontal: 28,
  },
  authSlideBackBtn: {
    alignItems: "center",
    alignSelf: "flex-start",
    height: 40,
    justifyContent: "center",
    marginBottom: 12,
    marginLeft: -6,
    width: 40,
  },
  authSlideMain: {
    flexShrink: 0,
  },
  authSlideHeader: {
    alignItems: "flex-start",
    alignSelf: "stretch",
    marginBottom: 4,
  },
  authTitle: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 52,
    letterSpacing: -1.6,
    lineHeight: 52,
    textAlign: "left",
  },
  authTitleLogin: {
    fontSize: 36,
    letterSpacing: -1.1,
    lineHeight: 38,
  },
  authDot: {
    color: colors.accent,
    fontFamily: F.display,
  },
  authSub: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 6,
    textAlign: "left",
  },
  forgotPasswordBtn: {
    alignSelf: "flex-end",
    marginBottom: 4,
    marginTop: -4,
    paddingVertical: 4,
  },
  forgotPasswordBtnInline: {
    alignSelf: "auto",
    marginBottom: 0,
    marginTop: 0,
  },
  forgotPasswordBtnDisabled: {
    opacity: 0.45,
  },
  forgotPasswordRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    justifyContent: "space-between",
    marginBottom: 4,
    marginTop: -4,
  },
  forgotPasswordText: {
    color: colors.accent,
    fontFamily: F.semiBold,
    fontSize: 13,
  },
  forgotPasswordTextDisabled: {
    color: colors.textMuted,
    opacity: 0.7,
  },
  backToSignInBtn: {
    alignItems: "center",
    marginBottom: 12,
    paddingVertical: 4,
  },
  backToSignInText: {
    color: colors.textSecondary,
    fontFamily: F.semiBold,
    fontSize: 14,
  },
  tabs: {
    borderBottomColor: colors.isDark ? "rgba(255,255,255,0.10)" : colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    marginTop: 22,
    width: "100%",
  },
  tab: {
    alignItems: "center",
    borderBottomColor: "transparent",
    borderBottomWidth: 2,
    flex: 1,
    justifyContent: "center",
    marginBottom: -StyleSheet.hairlineWidth,
    minHeight: 44,
    paddingBottom: 12,
  },
  tabActive: {
    borderBottomColor: colors.text,
  },
  tabText: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 14,
  },
  tabTextActive: {
    color: colors.text,
  },
  authCard: {
    backgroundColor: "transparent",
    borderWidth: 0,
    gap: 14,
    marginTop: 20,
    padding: 0,
  },
  socialButtons: {
    gap: 12,
    width: "100%",
  },
  orRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  orLine: {
    backgroundColor: colors.isDark ? "rgba(255,255,255,0.10)" : colors.border,
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  orText: {
    color: colors.textMuted,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  fieldGroup: {
    gap: 7,
  },
  fieldShell: {
    alignItems: "center",
    backgroundColor: colors.isDark ? "#1A1A1A" : colors.surfaceMuted,
    borderRadius: 4,
    flexDirection: "row",
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 16,
  },
  fieldInput: {
    color: colors.text,
    flex: 1,
    fontFamily: F.bold,
    fontSize: 16,
    letterSpacing: 0,
  },
  noticeCard: {
    backgroundColor: colors.noticeSoft,
    borderRadius: 4,
    padding: 14,
  },
  noticeText: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 14,
    lineHeight: 20,
  },
  errorCard: {
    backgroundColor: colors.errorSoft,
    borderRadius: 4,
    padding: 14,
  },
  errorText: {
    color: colors.error,
    fontFamily: F.bold,
    fontSize: 14,
    lineHeight: 20,
  },
  submitBtn: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: 4,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 16,
  },
  submitBtnDisabled: {
    opacity: 0.35,
  },
  submitBtnText: {
    color: "#0A0A0A",
    fontFamily: F.bold,
    fontSize: 16,
  },
  credentialSwitchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 18,
    justifyContent: "center",
  },
  credentialAltSection: {
    gap: 14,
    marginTop: 8,
    paddingTop: 4,
    width: "100%",
  },
  credentialAltHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  credentialAltLabel: {
    color: colors.textMuted,
    flexShrink: 0,
    fontFamily: F.medium,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  credentialSwitchBtn: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderWidth: 0,
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    minHeight: 36,
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  credentialSwitchBtnText: {
    color: colors.textMuted,
    flexShrink: 1,
    fontFamily: F.medium,
    fontSize: 14,
  },
  legal: {
    color: colors.textFaint,
    fontFamily: F.medium,
    fontSize: 12,
    letterSpacing: 0.2,
    marginTop: 20,
    textAlign: "center",
  },
  legalLink: {
    color: colors.textMuted,
    textDecorationLine: "underline",
  },
  });
}
