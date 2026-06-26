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
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  type StyleProp,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { PRIVACY_URL, TERMS_URL } from "../lib/legal";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { VideoView, useVideoPlayer } from "expo-video";
import Body, { type ExtendedBodyPart, type Slug } from "react-native-body-highlighter";

import { AppleSignInButton } from "../components/AppleSignInButton";
import { checkUsernameAvailability } from "../lib/api";
import { isAppleSignInAvailable } from "../lib/appleAuth";
import { F } from "../lib/fonts";
import {
  RECOVERY_MUSCLE_LABELS,
  RECOVERY_STAGE_META,
  type RecoveryStage,
} from "../lib/recovery";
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
} from "../types";
import {
  SUPPORTED_LANGUAGES,
  type LanguageCode,
  useLocalization,
} from "../lib/localization";
import { ONBOARDING_TRANSLATION_SOURCES } from "../lib/translationSources";
import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  normalizeEquipmentList,
  type EquipmentToken,
} from "../lib/equipment";

const AUTH_SLIDE_INDEX = 10;
const ONBOARDING_STEP_COUNT = AUTH_SLIDE_INDEX - 1;
const AGE_ITEM_WIDTH = 56;
const AGE_ITEM_GAP = 8;
const AGE_SNAP_INTERVAL = AGE_ITEM_WIDTH + AGE_ITEM_GAP;
const TRY_DEMO_SLIDE_INDEX = 7;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
/** Async availability check is debounced to avoid hammering the API. */
const USERNAME_AVAILABILITY_DEBOUNCE_MS = 350;
const MIN_ONBOARDING_AGE = 1;
const MAX_ONBOARDING_AGE = 100;
const SUGGESTED_BIRTH_AGE = 22;
const WORKOUT_VIDEO = require("../../assets/newonb.mp4");
const NUNO_VIDEO = require("../../assets/nuno.mov");
const NICOLETTE_VIDEO = require("../../assets/nicolette.mp4");
const FITFO_APP_ICON = require("../../assets/vector-no-bg.png");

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
    welcomeBackground: isDark ? "#0F0802" : theme.colors.background,
    stepBackground: isDark ? "#080706" : theme.colors.background,
    authBackground: isDark ? "#090909" : theme.colors.background,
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
  isSubmitting?: boolean;
  notice?: string | null;
  onAppleSignIn: () => void;
  onChangeIndex: (index: number) => void;
  onCompleteReview?: () => void;
  onCreateAccount: (fullName: string, phone: string) => void;
  onLogin: (phone: string) => void;
  onOnboardingPayloadChange?: (payload: SaveOnboardingRequest | null) => void;
  /**
   * Username chosen during the onboarding carousel. Forwarded to the app
   * shell so it can claim the handle via `PUT /auth/username` immediately
   * after onboarding is saved post-signup. The mandatory `UsernameScreen`
   * still serves as a fallback if the claim races with another user.
   */
  onProposedUsernameChange?: (username: string | null) => void;
  onSelectMode: (mode: Exclude<AuthMode, "otp">) => void;
  onThemeModeChange?: (mode: ThemeMode) => void;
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
  { icon: "trophy-outline", label: "Hybrid athlete training", value: "athletic_performance" },
  { icon: "checkmark-circle-outline", label: "Stay consistent", value: "stay_active" },
];

const sexOptions: Array<{ label: string; sub: string; value: OnboardingSex }> = [
  { label: "Male", sub: "He / him", value: "male" },
  { label: "Female", sub: "She / her", value: "female" },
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
  if (days <= 4) return "A balanced weekly split.";
  if (days <= 5) return "Serious, steady volume.";
  return "High frequency — train almost daily.";
}

type LanguageScreenCopy = {
  continue: string;
  error: string;
  preparing: string;
  preparingBody: string;
  retry: string;
  subtitle: string;
  title: string;
};

const LANGUAGE_SCREEN_COPY: Record<LanguageCode, LanguageScreenCopy> = {
  en: {
    title: "Choose your language.",
    subtitle: "Fitfo will keep using this language across the app.",
    continue: "Continue",
    preparing: "Preparing language...",
    preparingBody: "Preparing your language...",
    retry: "Try again",
    error: "Could not prepare this language. Check your connection and try again.",
  },
  es: {
    title: "Elige tu idioma.",
    subtitle: "Fitfo seguirá usando este idioma en toda la app.",
    continue: "Continuar",
    preparing: "Preparando idioma...",
    preparingBody: "Preparando tu idioma...",
    retry: "Intentar de nuevo",
    error: "No se pudo preparar este idioma. Revisa tu conexión e inténtalo de nuevo.",
  },
  fr: {
    title: "Choisis ta langue.",
    subtitle: "Fitfo continuera d'utiliser cette langue dans toute l'app.",
    continue: "Continuer",
    preparing: "Préparation de la langue...",
    preparingBody: "Préparation de ta langue...",
    retry: "Réessayer",
    error: "Impossible de préparer cette langue. Vérifie ta connexion et réessaie.",
  },
  pt: {
    title: "Escolha seu idioma.",
    subtitle: "O Fitfo continuará usando este idioma em todo o app.",
    continue: "Continuar",
    preparing: "Preparando idioma...",
    preparingBody: "Preparando seu idioma...",
    retry: "Tentar novamente",
    error: "Não foi possível preparar este idioma. Verifique sua conexão e tente novamente.",
  },
  de: {
    title: "Wähle deine Sprache.",
    subtitle: "Fitfo verwendet diese Sprache in der gesamten App.",
    continue: "Weiter",
    preparing: "Sprache wird vorbereitet...",
    preparingBody: "Deine Sprache wird vorbereitet...",
    retry: "Erneut versuchen",
    error: "Diese Sprache konnte nicht vorbereitet werden. Prüfe deine Verbindung und versuche es erneut.",
  },
  "zh-Hans": {
    title: "选择你的语言。",
    subtitle: "Fitfo 将在整个应用中使用此语言。",
    continue: "继续",
    preparing: "正在准备语言...",
    preparingBody: "正在准备你的语言...",
    retry: "重试",
    error: "无法准备此语言。请检查网络连接后重试。",
  },
  "zh-Hant": {
    title: "選擇你的語言。",
    subtitle: "Fitfo 將在整個 App 中使用此語言。",
    continue: "繼續",
    preparing: "正在準備語言...",
    preparingBody: "正在準備你的語言...",
    retry: "重試",
    error: "無法準備此語言。請檢查連線後再試。",
  },
  ja: {
    title: "言語を選択してください。",
    subtitle: "Fitfo はアプリ全体でこの言語を使い続けます。",
    continue: "続ける",
    preparing: "言語を準備中...",
    preparingBody: "言語を準備しています...",
    retry: "もう一度試す",
    error: "この言語を準備できませんでした。接続を確認してもう一度お試しください。",
  },
  ko: {
    title: "언어를 선택하세요.",
    subtitle: "Fitfo는 앱 전체에서 이 언어를 계속 사용합니다.",
    continue: "계속",
    preparing: "언어 준비 중...",
    preparingBody: "언어를 준비하는 중...",
    retry: "다시 시도",
    error: "이 언어를 준비하지 못했습니다. 연결을 확인하고 다시 시도하세요.",
  },
  hi: {
    title: "अपनी भाषा चुनें।",
    subtitle: "Fitfo पूरे ऐप में इसी भाषा का उपयोग करेगा।",
    continue: "जारी रखें",
    preparing: "भाषा तैयार हो रही है...",
    preparingBody: "आपकी भाषा तैयार हो रही है...",
    retry: "फिर कोशिश करें",
    error: "यह भाषा तैयार नहीं हो सकी। अपना कनेक्शन जांचें और फिर कोशिश करें।",
  },
  ar: {
    title: "اختر لغتك.",
    subtitle: "سيستخدم Fitfo هذه اللغة في التطبيق كله.",
    continue: "متابعة",
    preparing: "جار تجهيز اللغة...",
    preparingBody: "جار تجهيز لغتك...",
    retry: "حاول مرة أخرى",
    error: "تعذر تجهيز هذه اللغة. تحقق من اتصالك وحاول مرة أخرى.",
  },
  bn: {
    title: "আপনার ভাষা বেছে নিন।",
    subtitle: "Fitfo পুরো অ্যাপে এই ভাষা ব্যবহার করবে।",
    continue: "চালিয়ে যান",
    preparing: "ভাষা প্রস্তুত হচ্ছে...",
    preparingBody: "আপনার ভাষা প্রস্তুত হচ্ছে...",
    retry: "আবার চেষ্টা করুন",
    error: "এই ভাষা প্রস্তুত করা যায়নি। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।",
  },
  ru: {
    title: "Выберите язык.",
    subtitle: "Fitfo будет использовать этот язык во всем приложении.",
    continue: "Продолжить",
    preparing: "Подготовка языка...",
    preparingBody: "Подготавливаем ваш язык...",
    retry: "Повторить",
    error: "Не удалось подготовить этот язык. Проверьте подключение и попробуйте снова.",
  },
  it: {
    title: "Scegli la tua lingua.",
    subtitle: "Fitfo continuerà a usare questa lingua in tutta l'app.",
    continue: "Continua",
    preparing: "Preparazione lingua...",
    preparingBody: "Preparazione della tua lingua...",
    retry: "Riprova",
    error: "Non è stato possibile preparare questa lingua. Controlla la connessione e riprova.",
  },
  nl: {
    title: "Kies je taal.",
    subtitle: "Fitfo blijft deze taal in de hele app gebruiken.",
    continue: "Doorgaan",
    preparing: "Taal voorbereiden...",
    preparingBody: "Je taal voorbereiden...",
    retry: "Opnieuw proberen",
    error: "Kan deze taal niet voorbereiden. Controleer je verbinding en probeer opnieuw.",
  },
  sv: {
    title: "Välj ditt språk.",
    subtitle: "Fitfo kommer att använda det här språket i hela appen.",
    continue: "Fortsätt",
    preparing: "Förbereder språk...",
    preparingBody: "Förbereder ditt språk...",
    retry: "Försök igen",
    error: "Det gick inte att förbereda språket. Kontrollera anslutningen och försök igen.",
  },
  no: {
    title: "Velg språket ditt.",
    subtitle: "Fitfo kommer til å bruke dette språket i hele appen.",
    continue: "Fortsett",
    preparing: "Forbereder språk...",
    preparingBody: "Forbereder språket ditt...",
    retry: "Prøv igjen",
    error: "Kunne ikke forberede dette språket. Sjekk tilkoblingen og prøv igjen.",
  },
  da: {
    title: "Vælg dit sprog.",
    subtitle: "Fitfo bliver ved med at bruge dette sprog i hele appen.",
    continue: "Fortsæt",
    preparing: "Forbereder sprog...",
    preparingBody: "Forbereder dit sprog...",
    retry: "Prøv igen",
    error: "Kunne ikke forberede dette sprog. Tjek forbindelsen, og prøv igen.",
  },
  fi: {
    title: "Valitse kielesi.",
    subtitle: "Fitfo käyttää tätä kieltä koko sovelluksessa.",
    continue: "Jatka",
    preparing: "Valmistellaan kieltä...",
    preparingBody: "Valmistellaan kieltäsi...",
    retry: "Yritä uudelleen",
    error: "Tätä kieltä ei voitu valmistella. Tarkista yhteys ja yritä uudelleen.",
  },
  pl: {
    title: "Wybierz język.",
    subtitle: "Fitfo będzie używać tego języka w całej aplikacji.",
    continue: "Kontynuuj",
    preparing: "Przygotowywanie języka...",
    preparingBody: "Przygotowujemy Twój język...",
    retry: "Spróbuj ponownie",
    error: "Nie udało się przygotować tego języka. Sprawdź połączenie i spróbuj ponownie.",
  },
  tr: {
    title: "Dilini seç.",
    subtitle: "Fitfo uygulama genelinde bu dili kullanmaya devam edecek.",
    continue: "Devam et",
    preparing: "Dil hazırlanıyor...",
    preparingBody: "Dilin hazırlanıyor...",
    retry: "Tekrar dene",
    error: "Bu dil hazırlanamadı. Bağlantını kontrol edip tekrar dene.",
  },
  vi: {
    title: "Chọn ngôn ngữ của bạn.",
    subtitle: "Fitfo sẽ tiếp tục dùng ngôn ngữ này trong toàn bộ ứng dụng.",
    continue: "Tiếp tục",
    preparing: "Đang chuẩn bị ngôn ngữ...",
    preparingBody: "Đang chuẩn bị ngôn ngữ của bạn...",
    retry: "Thử lại",
    error: "Không thể chuẩn bị ngôn ngữ này. Kiểm tra kết nối rồi thử lại.",
  },
  th: {
    title: "เลือกภาษาของคุณ.",
    subtitle: "Fitfo จะใช้ภาษานี้ทั่วทั้งแอป.",
    continue: "ดำเนินการต่อ",
    preparing: "กำลังเตรียมภาษา...",
    preparingBody: "กำลังเตรียมภาษาของคุณ...",
    retry: "ลองอีกครั้ง",
    error: "ไม่สามารถเตรียมภาษานี้ได้ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง.",
  },
  id: {
    title: "Pilih bahasa Anda.",
    subtitle: "Fitfo akan tetap menggunakan bahasa ini di seluruh aplikasi.",
    continue: "Lanjutkan",
    preparing: "Menyiapkan bahasa...",
    preparingBody: "Menyiapkan bahasa Anda...",
    retry: "Coba lagi",
    error: "Tidak dapat menyiapkan bahasa ini. Periksa koneksi Anda dan coba lagi.",
  },
  ms: {
    title: "Pilih bahasa anda.",
    subtitle: "Fitfo akan terus menggunakan bahasa ini di seluruh aplikasi.",
    continue: "Teruskan",
    preparing: "Menyediakan bahasa...",
    preparingBody: "Menyediakan bahasa anda...",
    retry: "Cuba lagi",
    error: "Tidak dapat menyediakan bahasa ini. Semak sambungan anda dan cuba lagi.",
  },
  tl: {
    title: "Piliin ang wika mo.",
    subtitle: "Patuloy na gagamitin ng Fitfo ang wikang ito sa buong app.",
    continue: "Magpatuloy",
    preparing: "Inihahanda ang wika...",
    preparingBody: "Inihahanda ang wika mo...",
    retry: "Subukan muli",
    error: "Hindi maihanda ang wikang ito. Tingnan ang koneksyon at subukan muli.",
  },
  uk: {
    title: "Оберіть мову.",
    subtitle: "Fitfo використовуватиме цю мову в усьому застосунку.",
    continue: "Продовжити",
    preparing: "Підготовка мови...",
    preparingBody: "Готуємо вашу мову...",
    retry: "Спробувати ще раз",
    error: "Не вдалося підготувати цю мову. Перевірте з'єднання та спробуйте ще раз.",
  },
  el: {
    title: "Επίλεξε τη γλώσσα σου.",
    subtitle: "Το Fitfo θα χρησιμοποιεί αυτή τη γλώσσα σε όλη την εφαρμογή.",
    continue: "Συνέχεια",
    preparing: "Προετοιμασία γλώσσας...",
    preparingBody: "Προετοιμάζουμε τη γλώσσα σου...",
    retry: "Δοκίμασε ξανά",
    error: "Δεν ήταν δυνατή η προετοιμασία αυτής της γλώσσας. Έλεγξε τη σύνδεση και δοκίμασε ξανά.",
  },
  he: {
    title: "בחר את השפה שלך.",
    subtitle: "Fitfo תמשיך להשתמש בשפה הזו בכל האפליקציה.",
    continue: "המשך",
    preparing: "מכין את השפה...",
    preparingBody: "מכין את השפה שלך...",
    retry: "נסה שוב",
    error: "לא ניתן להכין את השפה הזו. בדוק את החיבור ונסה שוב.",
  },
  fa: {
    title: "زبان خود را انتخاب کنید.",
    subtitle: "Fitfo از این زبان در سراسر برنامه استفاده خواهد کرد.",
    continue: "ادامه",
    preparing: "در حال آماده سازی زبان...",
    preparingBody: "در حال آماده سازی زبان شما...",
    retry: "دوباره تلاش کنید",
    error: "آماده سازی این زبان ممکن نشد. اتصال خود را بررسی کنید و دوباره تلاش کنید.",
  },
  ur: {
    title: "اپنی زبان منتخب کریں۔",
    subtitle: "Fitfo پوری ایپ میں یہی زبان استعمال کرے گا۔",
    continue: "جاری رکھیں",
    preparing: "زبان تیار ہو رہی ہے...",
    preparingBody: "آپ کی زبان تیار ہو رہی ہے...",
    retry: "دوبارہ کوشش کریں",
    error: "یہ زبان تیار نہیں ہو سکی۔ اپنا کنکشن چیک کریں اور دوبارہ کوشش کریں۔",
  },
  ta: {
    title: "உங்கள் மொழியைத் தேர்வுசெய்க.",
    subtitle: "Fitfo முழு பயன்பாட்டிலும் இந்த மொழியை பயன்படுத்தும்.",
    continue: "தொடரவும்",
    preparing: "மொழி தயாராகிறது...",
    preparingBody: "உங்கள் மொழி தயாராகிறது...",
    retry: "மீண்டும் முயற்சி செய்க",
    error: "இந்த மொழியை தயாரிக்க முடியவில்லை. இணைப்பைச் சரிபார்த்து மீண்டும் முயற்சி செய்க.",
  },
  te: {
    title: "మీ భాషను ఎంచుకోండి.",
    subtitle: "Fitfo మొత్తం యాప్‌లో ఈ భాషనే ఉపయోగిస్తుంది.",
    continue: "కొనసాగించు",
    preparing: "భాష సిద్ధమవుతోంది...",
    preparingBody: "మీ భాష సిద్ధమవుతోంది...",
    retry: "మళ్లీ ప్రయత్నించండి",
    error: "ఈ భాషను సిద్ధం చేయలేకపోయాం. కనెక్షన్‌ను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
  },
  mr: {
    title: "तुमची भाषा निवडा.",
    subtitle: "Fitfo संपूर्ण अॅपमध्ये हीच भाषा वापरेल.",
    continue: "सुरू ठेवा",
    preparing: "भाषा तयार होत आहे...",
    preparingBody: "तुमची भाषा तयार होत आहे...",
    retry: "पुन्हा प्रयत्न करा",
    error: "ही भाषा तयार करता आली नाही. तुमचे कनेक्शन तपासा आणि पुन्हा प्रयत्न करा.",
  },
  gu: {
    title: "તમારી ભાષા પસંદ કરો.",
    subtitle: "Fitfo આખી એપમાં આ ભાષાનો ઉપયોગ કરશે.",
    continue: "ચાલુ રાખો",
    preparing: "ભાષા તૈયાર થઈ રહી છે...",
    preparingBody: "તમારી ભાષા તૈયાર થઈ રહી છે...",
    retry: "ફરી પ્રયાસ કરો",
    error: "આ ભાષા તૈયાર કરી શકાઈ નથી. તમારું કનેક્શન તપાસો અને ફરી પ્રયાસ કરો.",
  },
  pa: {
    title: "ਆਪਣੀ ਭਾਸ਼ਾ ਚੁਣੋ।",
    subtitle: "Fitfo ਪੂਰੀ ਐਪ ਵਿੱਚ ਇਹੀ ਭਾਸ਼ਾ ਵਰਤੇਗਾ।",
    continue: "ਜਾਰੀ ਰੱਖੋ",
    preparing: "ਭਾਸ਼ਾ ਤਿਆਰ ਹੋ ਰਹੀ ਹੈ...",
    preparingBody: "ਤੁਹਾਡੀ ਭਾਸ਼ਾ ਤਿਆਰ ਹੋ ਰਹੀ ਹੈ...",
    retry: "ਫਿਰ ਕੋਸ਼ਿਸ਼ ਕਰੋ",
    error: "ਇਹ ਭਾਸ਼ਾ ਤਿਆਰ ਨਹੀਂ ਹੋ ਸਕੀ। ਆਪਣਾ ਕਨੈਕਸ਼ਨ ਜਾਂਚੋ ਅਤੇ ਫਿਰ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
  },
  ro: {
    title: "Alege limba.",
    subtitle: "Fitfo va folosi această limbă în toată aplicația.",
    continue: "Continuă",
    preparing: "Se pregătește limba...",
    preparingBody: "Se pregătește limba ta...",
    retry: "Încearcă din nou",
    error: "Nu s-a putut pregăti această limbă. Verifică conexiunea și încearcă din nou.",
  },
  cs: {
    title: "Vyberte jazyk.",
    subtitle: "Fitfo bude tento jazyk používat v celé aplikaci.",
    continue: "Pokračovat",
    preparing: "Připravuje se jazyk...",
    preparingBody: "Připravujeme váš jazyk...",
    retry: "Zkusit znovu",
    error: "Tento jazyk se nepodařilo připravit. Zkontrolujte připojení a zkuste to znovu.",
  },
  hu: {
    title: "Válaszd ki a nyelved.",
    subtitle: "A Fitfo ezt a nyelvet fogja használni az egész alkalmazásban.",
    continue: "Folytatás",
    preparing: "Nyelv előkészítése...",
    preparingBody: "A nyelved előkészítése...",
    retry: "Próbáld újra",
    error: "Nem sikerült előkészíteni ezt a nyelvet. Ellenőrizd a kapcsolatot, és próbáld újra.",
  },
  sk: {
    title: "Vyber si jazyk.",
    subtitle: "Fitfo bude tento jazyk používať v celej aplikácii.",
    continue: "Pokračovať",
    preparing: "Pripravuje sa jazyk...",
    preparingBody: "Pripravujeme tvoj jazyk...",
    retry: "Skúsiť znova",
    error: "Tento jazyk sa nepodarilo pripraviť. Skontroluj pripojenie a skús to znova.",
  },
  hr: {
    title: "Odaberi jezik.",
    subtitle: "Fitfo će koristiti ovaj jezik u cijeloj aplikaciji.",
    continue: "Nastavi",
    preparing: "Priprema jezika...",
    preparingBody: "Pripremamo tvoj jezik...",
    retry: "Pokušaj ponovno",
    error: "Nije moguće pripremiti ovaj jezik. Provjeri vezu i pokušaj ponovno.",
  },
  sr: {
    title: "Izaberi jezik.",
    subtitle: "Fitfo će koristiti ovaj jezik u celoj aplikaciji.",
    continue: "Nastavi",
    preparing: "Priprema jezika...",
    preparingBody: "Pripremamo tvoj jezik...",
    retry: "Pokušaj ponovo",
    error: "Nije moguće pripremiti ovaj jezik. Proveri vezu i pokušaj ponovo.",
  },
  bg: {
    title: "Изберете език.",
    subtitle: "Fitfo ще използва този език в цялото приложение.",
    continue: "Продължи",
    preparing: "Подготвяне на езика...",
    preparingBody: "Подготвяме вашия език...",
    retry: "Опитай отново",
    error: "Този език не можа да бъде подготвен. Проверете връзката и опитайте отново.",
  },
  ca: {
    title: "Tria el teu idioma.",
    subtitle: "Fitfo continuarà utilitzant aquest idioma a tota l'app.",
    continue: "Continua",
    preparing: "Preparant idioma...",
    preparingBody: "Preparant el teu idioma...",
    retry: "Torna-ho a provar",
    error: "No s'ha pogut preparar aquest idioma. Comprova la connexió i torna-ho a provar.",
  },
  sw: {
    title: "Chagua lugha yako.",
    subtitle: "Fitfo itaendelea kutumia lugha hii kwenye programu yote.",
    continue: "Endelea",
    preparing: "Inaandaa lugha...",
    preparingBody: "Inaandaa lugha yako...",
    retry: "Jaribu tena",
    error: "Haikuweza kuandaa lugha hii. Angalia muunganisho wako na ujaribu tena.",
  },
  am: {
    title: "ቋንቋዎን ይምረጡ።",
    subtitle: "Fitfo በመተግበሪያው ሁሉ ይህን ቋንቋ ይጠቀማል።",
    continue: "ቀጥል",
    preparing: "ቋንቋ በመዘጋጀት ላይ...",
    preparingBody: "ቋንቋዎ በመዘጋጀት ላይ...",
    retry: "እንደገና ይሞክሩ",
    error: "ይህን ቋንቋ ማዘጋጀት አልተቻለም። ግንኙነትዎን ያረጋግጡ እና እንደገና ይሞክሩ።",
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

const ageOptions = Array.from(
  { length: MAX_ONBOARDING_AGE - MIN_ONBOARDING_AGE + 1 },
  (_, index) => index + MIN_ONBOARDING_AGE,
);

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
  isSubmitting = false,
  notice,
  onAppleSignIn,
  onChangeIndex,
  onCompleteReview,
  onCreateAccount,
  onLogin,
  onOnboardingPayloadChange,
  onProposedUsernameChange,
  onSelectMode,
  onThemeModeChange,
  onUnitSystemChange,
  themeMode = "dark",
}: AuthLandingScreenProps) {
  const { width, height: windowHeight } = useWindowDimensions();
  /** Short phones (e.g. iPhone SE): tighten TikTok demo so the share control stays tappable. */
  const tryDemoTight = windowHeight < 720;
  const authTheme = useMemo(() => createAuthTheme(themeMode), [themeMode]);
  const { colors, styles } = authTheme;
  const { language, preloadTranslations, setLanguage } = useLocalization();
  const scrollRef = useRef<ScrollView>(null);
  const ageScrollRef = useRef<ScrollView>(null);
  const themePromptCompletedRef = useRef(false);
  const languagePreloadRequestRef = useRef(0);
  const [languagePreload, setLanguagePreload] = useState<{
    code: string;
    status: "idle" | "loading" | "ready" | "error";
  }>({ code: "en", status: "ready" });
  const languageScreenCopy = LANGUAGE_SCREEN_COPY[language];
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
  const workoutVideoPlayer = useVideoPlayer(WORKOUT_VIDEO, (player) => {
    player.loop = true;
    player.muted = true;
    player.playbackRate = 1.3;
    player.play();
  });
  const nunoVideoPlayer = useVideoPlayer(NUNO_VIDEO, (player) => {
    player.loop = true;
    player.muted = true;
    player.play();
  });
  const nicoletteVideoPlayer = useVideoPlayer(NICOLETTE_VIDEO, (player) => {
    player.loop = true;
    player.muted = true;
    player.play();
  });
  const [fullName, setFullName] = useState(initialFullName ?? "");
  const [phoneNumber, setPhoneNumber] = useState(initialPhoneNumber ?? "");
  const [isAppleAvailable, setIsAppleAvailable] = useState(false);
  const suggestedBirthYear = String(new Date().getFullYear() - SUGGESTED_BIRTH_AGE);
  const [birthMonth, setBirthMonth] = useState(initialBirthDateParts.month);
  const [birthDay, setBirthDay] = useState(initialBirthDateParts.day);
  const [birthYear, setBirthYear] = useState(initialBirthDateParts.year);
  const [sex, setSex] = useState<OnboardingSex | null>(
    initialOnboardingPayload?.sex ?? null,
  );
  const [selectedGoals, setSelectedGoals] = useState<OnboardingGoal[]>(
    initialOnboardingPayload?.goals ?? [],
  );
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>(
    initialOnboardingPayload?.experience_level ?? "intermediate",
  );
  const [daysPerWeek, setDaysPerWeek] = useState<number>(
    initialOnboardingPayload?.days_per_week ?? 4,
  );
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
  const [tryStage, setTryStage] = useState<"tiktok" | "share" | "import" | "workout">("tiktok");
  const isNicoletteDemo = sex === "female";
  const tryDemoVideoPlayer = isNicoletteDemo ? nicoletteVideoPlayer : nunoVideoPlayer;
  const demoCreatorName = isNicoletteDemo ? "Nicolette" : "Nuno";
  const demoCreatorHandle = isNicoletteDemo ? "@npfit2" : "@nunoliftz";
  const demoWorkoutTitle = isNicoletteDemo
    ? "Nicolette leg day"
    : "Nuno push workout";
  const demoCaption = isNicoletteDemo
    ? "Leg day from a saved reel. Share it into Fitfo."
    : "Push workout from a saved reel. Share it into Fitfo.";
  const demoWorkoutTag = isNicoletteDemo ? "leg day" : "push workout";
  const demoExerciseNames = isNicoletteDemo
    ? [
        { name: "Hip thrust", sets: 4, reps: 8 },
        { name: "Plate-loaded RDLs", sets: 4, reps: 8 },
        { name: "DB sumo squats", sets: 3, reps: 10 },
        { name: "Hamstring curls", sets: 3, reps: 12 },
        { name: "Hip abductors", sets: 3, reps: 12 },
      ]
    : [
        { name: "Single arm lateral raise", sets: 3, reps: 8 },
        { name: "Pec dec", sets: 3, reps: 8 },
        { name: "Incline press", sets: 3, reps: 8 },
        { name: "Shoulder press machine", sets: 3, reps: 8 },
        { name: "Tricep dip machine", sets: 2, reps: 8 },
        { name: "Single arm cable extension", sets: 2, reps: 10 },
      ];
  const demoTotalSets = demoExerciseNames.reduce((total, exercise) => total + exercise.sets, 0);
  // Viral-range mock counts (20k–40k), TikTok-style abbreviations.
  const demoLikeCountLabel = isNicoletteDemo ? "29.2K" : "34.8K";

  useEffect(() => { setFullName(initialFullName ?? ""); }, [initialFullName]);
  useEffect(() => { setPhoneNumber(initialPhoneNumber ?? ""); }, [initialPhoneNumber]);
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
    const id = setTimeout(() => {
      scrollRef.current?.scrollTo({ x: activeIndex * width, animated: true });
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

  useEffect(() => {
    if (computedAge == null) {
      return;
    }
    const clamped = Math.max(
      ageOptions[0],
      Math.min(ageOptions[ageOptions.length - 1], computedAge),
    );
    const id = setTimeout(() => {
      ageScrollRef.current?.scrollTo({
        animated: true,
        x: Math.max(0, ageOptions.indexOf(clamped)) * AGE_SNAP_INTERVAL,
      });
    }, 0);
    return () => clearTimeout(id);
  }, [computedAge]);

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
  ]);

  useEffect(() => {
    onOnboardingPayloadChange?.(onboardingPayload);
  }, [onOnboardingPayloadChange, onboardingPayload]);

  const ageWheelSidePadding = Math.max(0, (width - 48 - AGE_ITEM_WIDTH) / 2);
  const canSubmit = isReviewMode && !isReviewAuthSlide
    ? !isSubmitting
    : authMode === "signup"
      ? Boolean(fullName.trim() && phoneNumber.trim()) && !isSubmitting
      : Boolean(phoneNumber.trim()) && !isSubmitting;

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
  const beginLanguagePreload = useCallback(
    (code: string) => {
      const requestId = languagePreloadRequestRef.current + 1;
      languagePreloadRequestRef.current = requestId;

      if (code === "en") {
        setLanguagePreload({ code, status: "ready" });
        return;
      }

      setLanguagePreload({ code, status: "loading" });
      void preloadTranslations(ONBOARDING_TRANSLATION_SOURCES, code).then((ready) => {
        if (languagePreloadRequestRef.current !== requestId) {
          return;
        }
        setLanguagePreload({ code, status: ready ? "ready" : "error" });
      });
    },
    [preloadTranslations],
  );
  const handleSelectLanguage = useCallback(
    (code: string) => {
      void setLanguage(code);
      beginLanguagePreload(code);
    },
    [beginLanguagePreload, setLanguage],
  );
  const selectedLanguagePreloadStatus =
    languagePreload.code === language ? languagePreload.status : "idle";
  const handleLanguageContinue = () => {
    if (
      language !== "en" &&
      selectedLanguagePreloadStatus !== "loading" &&
      selectedLanguagePreloadStatus !== "ready"
    ) {
      beginLanguagePreload(language);
    }
    next();
  };
  const next = () => {
    if (onCompleteReview && activeIndex >= AUTH_SLIDE_INDEX - 1) {
      Keyboard.dismiss();
      onCompleteReview();
      return;
    }
    if (
      activeIndex === 1 &&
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
  const back = () => goTo(activeIndex - 1);

  const handleGetStarted = () => {
    goTo(1);
  };

  useEffect(() => {
    if (activeIndex !== 1 || language === "en") {
      return;
    }
    if (languagePreload.code === language && languagePreload.status !== "idle") {
      return;
    }
    beginLanguagePreload(language);
  }, [
    activeIndex,
    beginLanguagePreload,
    language,
    languagePreload.code,
    languagePreload.status,
  ]);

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
    const phone = phoneNumber.trim();
    const name = fullName.trim();
    if (authMode === "signup") {
      onCreateAccount(name, phone);
      return;
    }
    onLogin(phone);
  };

  const toggleGoal = (goal: OnboardingGoal) => {
    setSelectedGoals((current) =>
      current.includes(goal) ? current.filter((value) => value !== goal) : [...current, goal],
    );
  };

  useEffect(() => {
    if (tryStage !== "import") {
      return undefined;
    }

    const timer = setTimeout(() => {
      setTryStage("workout");
    }, 3000);

    return () => clearTimeout(timer);
  }, [tryStage]);

  const openTryShareSheet = () => setTryStage("share");
  const startTryImport = () => setTryStage("import");
  const resetTryDemo = () => {
    setTryStage("tiktok");
    tryDemoVideoPlayer.replay();
  };

  useEffect(() => {
    if (activeIndex === TRY_DEMO_SLIDE_INDEX && tryStage === "tiktok") {
      tryDemoVideoPlayer.replay();
    }
  }, [activeIndex, tryDemoVideoPlayer, tryStage]);

  return (
    <AuthThemeContext.Provider value={authTheme}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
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
        <View style={[styles.slide, { width }]}>
          <LinearGradient
            colors={colors.isDark ? ["#050505", "#130906", "#080808"] : [colors.background, colors.background]}
            style={styles.welcome}
          >
            <View style={styles.centerCopy}>
              <Text style={styles.wordmark}>fit<Text style={styles.wordmarkAccent}>fo</Text></Text>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.88}
                numberOfLines={1}
                style={styles.welcomeTitleLine}
              >
                Save a workout video.
              </Text>
              <Text style={styles.welcomeTitleAccentLine}>
                <Text style={styles.welcomeAccent}>Train it tomorrow.</Text>
              </Text>
            </View>
            <View style={styles.welcomeVideoStage}>
              <View style={styles.welcomeVideoCard}>
                <VideoView
                  allowsPictureInPicture={false}
                  contentFit="contain"
                  fullscreenOptions={{ enable: false }}
                  nativeControls={false}
                  player={workoutVideoPlayer}
                  playsInline
                  style={styles.welcomeVideo}
                />
                <LinearGradient
                  colors={["rgba(0,0,0,0.02)", "transparent", "rgba(0,0,0,0.38)"]}
                  pointerEvents="none"
                  style={styles.welcomeVideoScrim}
                />
              </View>
            </View>
            <View style={styles.bottomStack}>
              <PrimaryButton label="Get started" onPress={handleGetStarted} />
              <SecondaryButton label="Log in" onPress={() => onSelectMode("login")} />
              <Text style={styles.welcomeTrust}>Works with TikTok and Instagram.</Text>
              <Text style={styles.welcomeLegal}>
                By continuing you agree to the{" "}
                <Text
                  accessibilityRole="link"
                  onPress={() => void Linking.openURL(TERMS_URL)}
                  style={{ color: colors.accent, textDecorationLine: "underline" }}
                >
                  Terms
                </Text>
                {" and "}
                <Text
                  accessibilityRole="link"
                  onPress={() => void Linking.openURL(PRIVACY_URL)}
                  style={{ color: colors.accent, textDecorationLine: "underline" }}
                >
                  Privacy Policy
                </Text>
                .
              </Text>
            </View>
          </LinearGradient>
        </View>

        <StepSlide
          back={back}
          canContinue={selectedLanguagePreloadStatus !== "loading"}
          continueLabel={
            selectedLanguagePreloadStatus === "loading"
              ? languageScreenCopy.preparing
              : languageScreenCopy.continue
          }
          index={1}
          next={handleLanguageContinue}
          title={languageScreenCopy.title}
          subtitle={languageScreenCopy.subtitle}
          translateCopy={false}
          width={width}
          overlay={
            selectedLanguagePreloadStatus === "loading" ? (
              <View style={styles.languageLoadingOverlay}>
                <View style={styles.languageLoadingCard}>
                  <ActivityIndicator color={colors.accent} size="large" />
                  <Text translate={false} style={styles.languageLoadingText}>
                    {languageScreenCopy.preparingBody}
                  </Text>
                </View>
              </View>
            ) : null
          }
        >
          <View style={styles.languageList}>
            {SUPPORTED_LANGUAGES.map((option) => {
              const active = language === option.code;
              return (
                <Pressable
                  accessibilityLabel={option.nativeName}
                  accessibilityRole="button"
                  key={option.code}
                  onPress={() => {
                    handleSelectLanguage(option.code);
                  }}
                  style={({ pressed }) => [
                    styles.languageRow,
                    active && styles.languageRowActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.languageCopy}>
                    <Text translate={false} style={styles.languageNative}>
                      {option.nativeName}
                    </Text>
                    {language === "en" ? (
                      <Text translate={false} style={styles.languageEnglish}>
                        {option.englishName}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[styles.languageCheck, active && styles.languageCheckActive]}>
                    {active ? (
                      <Ionicons color={colors.onAccent} name="checkmark" size={15} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {selectedLanguagePreloadStatus === "loading" ? (
              <Text translate={false} style={styles.languageStatusText}>
                {languageScreenCopy.preparingBody}
              </Text>
            ) : null}
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue={hasValidBirthDate}
          index={2}
          next={next}
          title="When's your birthday?"
          subtitle="We'll use this for age-based defaults."
          width={width}
        >
          <View style={styles.birthDateCard}>
            <Text style={styles.fieldLabel}>Birthday</Text>
            <View style={styles.birthDateRow}>
              <StatInput
                label="Month"
                onChange={setBirthMonth}
                placeholder="1-12"
                suffix=""
                value={birthMonth}
              />
              <StatInput
                label="Day"
                onChange={setBirthDay}
                placeholder="1-31"
                suffix=""
                value={birthDay}
              />
              <StatInput
                label="Year"
                onChange={setBirthYear}
                placeholder={suggestedBirthYear}
                suffix=""
                value={birthYear}
              />
            </View>
          </View>
          <View style={styles.ageCard}>
            <Text style={styles.fieldLabel}>Your age</Text>
            <View style={styles.ageWheelWindow}>
              <View pointerEvents="none" style={styles.ageWheelCenter} />
              <ScrollView
                ref={ageScrollRef}
                contentContainerStyle={[
                  styles.ageRow,
                  { paddingHorizontal: ageWheelSidePadding },
                ]}
                decelerationRate="fast"
                horizontal
                pointerEvents="none"
                scrollEnabled={false}
                showsHorizontalScrollIndicator={false}
                snapToInterval={AGE_SNAP_INTERVAL}
                snapToAlignment="start"
              >
                {ageOptions.map((option) => {
                  const selected = computedAge === option;
                  return (
                    <View
                      key={option}
                      style={[styles.ageWheelItem, selected && styles.ageWheelItemActive]}
                    >
                      <Text style={[styles.ageWheelText, selected && styles.ageWheelTextActive]}>
                        {option}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue={Boolean(sex)}
          index={3}
          next={next}
          title="What's your sex?"
          subtitle="Used for creator-style previews and personalization."
          width={width}
        >
          <View style={styles.optionList}>
            {sexOptions.map((option) => (
              <OptionRow
                key={option.value}
                active={sex === option.value}
                label={option.label}
                onPress={() => {
                  setSex(option.value);
                  next();
                }}
                sub={option.sub}
              />
            ))}
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue={selectedGoals.length > 0}
          index={4}
          next={next}
          title="What drives you?"
          subtitle="Pick all that fit. Fitfo will bias your setup around these goals."
          width={width}
        >
          <View style={styles.goalGrid}>
            {goals.map((goal) => {
              const active = selectedGoals.includes(goal.value);
              return (
                <Pressable
                  key={goal.value}
                  onPress={() => toggleGoal(goal.value)}
                  style={[styles.goalChip, active && styles.goalChipActive]}
                >
                  <Ionicons color={active ? colors.onAccent : colors.accent} name={goal.icon} size={17} />
                  <Text style={[styles.goalText, active && styles.goalTextActive]}>{goal.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue={hasValidWeight && hasValidHeight}
          index={5}
          next={next}
          title="Height and weight"
          subtitle="This gives progress charts a baseline. You can edit it any time."
          width={width}
        >
          <View style={styles.measurementsStack}>
            <MeasurementUnitsToggle
              onChange={handleUnitSystemChange}
              unitSystem={unitSystem}
            />
            <View style={styles.statsCard}>
              {unitSystem === "metric" ? (
                <>
                  <View style={styles.fieldGrid}>
                    <StatInput
                      decimal
                      label="Weight"
                      onChange={setWeightKg}
                      suffix="kg"
                      value={weightKg}
                    />
                  </View>
                  <View style={styles.fieldGrid}>
                    <StatInput
                      label="Height"
                      onChange={setHeightCm}
                      suffix="cm"
                      value={heightCm}
                    />
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.fieldGrid}>
                    <StatInput label="Weight" onChange={setWeightLbs} suffix="lb" value={weightLbs} />
                  </View>
                  <View style={styles.fieldGrid}>
                    <StatInput label="Feet" onChange={setHeightFeet} suffix="ft" value={heightFeet} />
                    <StatInput label="Inches" onChange={setHeightInches} suffix="in" value={heightInches} />
                  </View>
                </>
              )}
            </View>
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue={canContinueFromUsername}
          index={6}
          next={next}
          title="Pick your username."
          subtitle="This handle is unique to you. We'll lock it in when you sign up."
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
                <Ionicons
                  color={colors.success}
                  name="checkmark-circle"
                  size={22}
                />
              ) : usernameAvailability === "taken" ? (
                <Ionicons
                  color={colors.error}
                  name="close-circle"
                  size={22}
                />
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

        <StepSlide
          back={back}
          canContinue
          compact
          index={7}
          next={next}
          showContinue={tryStage === "workout"}
          title="Take it for a spin."
          subtitle="Tap Share, choose Fitfo, and watch the workout appear."
          width={width}
        >
          <View style={styles.tryPhoneShell}>
            <View style={styles.tryPhoneScreen}>
              <VideoView
                allowsPictureInPicture={false}
                contentFit="cover"
                fullscreenOptions={{ enable: false }}
                nativeControls={false}
                player={tryDemoVideoPlayer}
                playsInline
                pointerEvents="none"
                style={styles.tiktokVideo}
              />
              <LinearGradient
                colors={["rgba(0,0,0,0.55)", "rgba(0,0,0,0.04)", "rgba(0,0,0,0.7)"]}
                pointerEvents="none"
                style={styles.tiktokScrim}
              />

              <View style={styles.tiktokStatus}>
                <Text style={styles.tiktokTime}>8:57</Text>
                <View style={styles.tiktokStatusIcons}>
                  <Ionicons color="#FFFFFF" name="cellular" size={14} />
                  <Ionicons color="#FFFFFF" name="wifi" size={14} />
                  <Ionicons color="#FFFFFF" name="battery-full" size={18} />
                </View>
              </View>

              <View style={styles.tiktokTabs}>
                <Text style={styles.tiktokTabMuted}>Explore</Text>
                <Text style={styles.tiktokTabMuted}>Following</Text>
                <View style={styles.tiktokTabActiveWrap}>
                  <Text style={styles.tiktokTabActive}>For You</Text>
                  <View style={styles.tiktokTabUnderline} />
                </View>
                <Ionicons color="#FFFFFF" name="search" size={24} />
              </View>

              <View
                style={[
                  styles.tiktokSideRail,
                  tryDemoTight && styles.tiktokSideRailTight,
                ]}
              >
                <View
                  style={[
                    styles.tiktokAvatar,
                    tryDemoTight && styles.tiktokAvatarTight,
                  ]}
                >
                  <Text
                    style={[
                      styles.tiktokAvatarText,
                      tryDemoTight && styles.tiktokAvatarTextTight,
                    ]}
                  >
                    {demoCreatorName[0]}
                  </Text>
                  <View
                    style={[
                      styles.tiktokAvatarPlus,
                      tryDemoTight && styles.tiktokAvatarPlusTight,
                    ]}
                  >
                    <Ionicons
                      color="#FFFFFF"
                      name="add"
                      size={tryDemoTight ? 11 : 13}
                    />
                  </View>
                </View>
                <TikTokAction
                  icon="heart"
                  iconSize={tryDemoTight ? 26 : 30}
                  label={demoLikeCountLabel}
                  labelStyle={tryDemoTight ? styles.tiktokActionTextTight : undefined}
                />
                <TikTokAction
                  icon="chatbubble-ellipses"
                  iconSize={tryDemoTight ? 26 : 30}
                  label="Add 1st"
                  labelStyle={tryDemoTight ? styles.tiktokActionTextTight : undefined}
                />
                <TikTokAction
                  icon="bookmark"
                  iconSize={tryDemoTight ? 26 : 30}
                  label="6"
                  labelStyle={tryDemoTight ? styles.tiktokActionTextTight : undefined}
                />
                <Pressable
                  hitSlop={12}
                  onPress={openTryShareSheet}
                  style={({ pressed }) => [
                    styles.tiktokAction,
                    styles.tiktokShareAction,
                    tryStage === "tiktok" && styles.tiktokShareActionPrompt,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    color="#FFFFFF"
                    name="arrow-redo"
                    size={tryDemoTight ? 28 : 32}
                  />
                  <Text
                    style={[
                      styles.tiktokActionText,
                      tryDemoTight && styles.tiktokActionTextTight,
                    ]}
                  >
                    Share
                  </Text>
                </Pressable>
              </View>

              <View style={styles.tiktokCaption}>
                <Text style={styles.tiktokCreator}>{demoCreatorHandle}</Text>
                <Text style={styles.tiktokCaptionText}>{demoCaption}</Text>
              </View>

              <View style={styles.tiktokBottomNav}>
                <View style={styles.tiktokNavItem}>
                  <Ionicons color="#FFFFFF" name="home" size={22} />
                  <Text style={styles.tiktokNavTextActive}>Home</Text>
                </View>
                <View style={styles.tiktokNavItem}>
                  <Ionicons color="rgba(255,255,255,0.72)" name="people-outline" size={22} />
                  <Text style={styles.tiktokNavText}>Friends</Text>
                </View>
                <View style={styles.tiktokPostButton}>
                  <Ionicons color="#050505" name="add" size={24} />
                </View>
                <View style={styles.tiktokNavItem}>
                  <Ionicons color="rgba(255,255,255,0.72)" name="chatbox-outline" size={22} />
                  <Text style={styles.tiktokNavText}>Inbox</Text>
                </View>
                <View style={styles.tiktokNavItem}>
                  <Ionicons color="rgba(255,255,255,0.72)" name="person-outline" size={22} />
                  <Text style={styles.tiktokNavText}>Profile</Text>
                </View>
              </View>

              {tryStage === "tiktok" ? (
                <View
                  pointerEvents="box-none"
                  style={[
                    styles.tapShareCallout,
                    tryDemoTight && styles.tapShareCalloutTight,
                  ]}
                >
                  <Text style={styles.tapShareTitle}>Tap Share</Text>
                  <Text style={styles.tapShareBody}>Start like you would in TikTok.</Text>
                </View>
              ) : null}

              {tryStage === "share" ? (
                <View style={styles.tiktokShareSheet}>
                  <View style={styles.shareSheetHandle} />
                  <View style={styles.shareSheetHeader}>
                    <Ionicons color="#FFFFFF" name="search" size={24} />
                    <Text style={styles.shareSheetTitle}>Send to</Text>
                    <Pressable onPress={() => setTryStage("tiktok")} hitSlop={10}>
                      <Ionicons color="#FFFFFF" name="close" size={26} />
                    </Pressable>
                  </View>
                  <View style={styles.shareContactRow}>
                    {["Maya", "Sam", "Ari", "Dev"].map((name) => (
                      <View key={name} style={styles.shareContact}>
                        <View style={styles.shareContactAvatar}>
                          <Text style={styles.shareContactInitial}>{name[0]}</Text>
                        </View>
                        <Text numberOfLines={1} style={styles.shareContactName}>{name}</Text>
                      </View>
                    ))}
                  </View>
                  <View style={styles.shareAppRow}>
                    <ShareAppButton color={colors.isDark ? colors.surfaceStrong : colors.accent} icon="chatbubble" label="SMS" />
                    <ShareAppButton color={colors.isDark ? colors.surfaceStrong : colors.accent} icon="link" label="Copy link" />
                    <Pressable onPress={startTryImport} style={({ pressed }) => [styles.fitfoShareButton, pressed && styles.pressed]}>
                      <View style={styles.fitfoShareIcon}>
                        <Image resizeMode="cover" source={FITFO_APP_ICON} style={styles.fitfoShareLogoImage} />
                      </View>
                      <Text style={styles.fitfoShareText}>Fitfo</Text>
                    </Pressable>
                    <ShareAppButton color={colors.isDark ? colors.surfaceStrong : colors.accent} icon="logo-instagram" label="Instagram" />
                  </View>
                  <Text style={styles.fitfoPrompt}>Tap Fitfo to import this workout.</Text>
                </View>
              ) : null}

              {tryStage === "import" ? (
                <View style={styles.importOverlay}>
                  <View style={styles.importModal}>
                    <View style={styles.importBadge}>
                      <ActivityIndicator color={colors.onAccent} size="small" />
                    </View>
                    <Text style={styles.importTitle}>Importing to Fitfo</Text>
                    <Text style={styles.importBody}>Reading caption, frames, and exercises...</Text>
                    <View style={styles.importPulseRow}>
                      <View style={[styles.importPulseDot, styles.importPulseDotHot]} />
                      <View style={styles.importPulseDot} />
                      <View style={styles.importPulseDot} />
                    </View>
                  </View>
                </View>
              ) : null}

              {tryStage === "workout" ? (
                <View style={styles.importedWorkoutSheet}>
                  <View style={styles.importedTopBar}>
                    <Pressable onPress={resetTryDemo} style={({ pressed }) => [styles.importedRoundButton, pressed && styles.pressed]}>
                      <Ionicons color={colors.accent} name="chevron-back" size={20} />
                    </Pressable>
                    <Image resizeMode="cover" source={FITFO_APP_ICON} style={styles.importedLogo} />
                    <View style={[styles.importedRoundButton, styles.importedCoachButton]}>
                      <Ionicons color="#FFFFFF" name="barbell-outline" size={18} />
                    </View>
                  </View>

                  <View style={styles.importedWorkoutContent}>
                    <View style={styles.importedHeader}>
                      <Text style={styles.importedKicker}>Current session</Text>
                      <View style={styles.importedStatusPill}>
                        <Ionicons color={colors.accent} name="checkmark-circle" size={13} />
                        <Text style={styles.importedStatusText}>Imported</Text>
                      </View>
                    </View>
                    <Text style={styles.importedTitle}>{demoWorkoutTitle}</Text>
                    <Text style={styles.importedSubtitle}>
                      Imported from TikTok and tagged as {demoWorkoutTag}.
                    </Text>
                    <View style={styles.originalReelPill}>
                      <Ionicons color={colors.accent} name="play-circle-outline" size={15} />
                      <Text style={styles.originalReelText}>View original reel</Text>
                      <Ionicons color={colors.accent} name="open-outline" size={13} />
                    </View>
                    <View style={styles.importedTimerCard}>
                      <Text style={styles.importedTimerLabel}>Time elapsed</Text>
                      <Text style={styles.importedTimerValue}>00:17</Text>
                      <Text style={styles.importedTimerMeta}>0 of {demoTotalSets} sets logged</Text>
                    </View>
                    <ScrollView
                      contentContainerStyle={styles.importedExerciseList}
                      showsVerticalScrollIndicator={false}
                      style={styles.importedExerciseScroll}
                    >
                      {demoExerciseNames.map((exercise) => (
                        <View key={exercise.name} style={styles.importedExerciseCard}>
                          <View style={styles.importedExerciseIcon}>
                            <Ionicons
                              color={colors.accent}
                              name={isNicoletteDemo ? "body-outline" : "barbell-outline"}
                              size={18}
                            />
                          </View>
                          <View style={styles.importedExerciseCopy}>
                            <Text numberOfLines={1} style={styles.importedExerciseName}>{exercise.name}</Text>
                            <Text style={styles.importedExerciseSub}>Follow coach notes</Text>
                          </View>
                          <Text style={styles.importedSetPill}>
                            {exercise.sets}x{exercise.reps}
                          </Text>
                          <View style={styles.importedTrash}>
                            <Ionicons color={colors.accent} name="close" size={16} />
                          </View>
                        </View>
                      ))}
                    </ScrollView>
                    <Pressable onPress={resetTryDemo} style={({ pressed }) => [styles.tryAgainButton, pressed && styles.pressed]}>
                      <Ionicons color={colors.onAccent} name="refresh" size={18} />
                      <Text style={styles.tryAgainText}>Try it again</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue
          index={8}
          next={next}
          title="How experienced are you?"
          subtitle="Sets the starting intensity for your community programs."
          width={width}
        >
          <View style={styles.optionList}>
            {experienceOptions.map((option) => (
              <OptionRow
                key={option.value}
                active={experienceLevel === option.value}
                label={option.label}
                meter={option.meter}
                onPress={() => {
                  setExperienceLevel(option.value);
                  next();
                }}
                sub={option.sub}
              />
            ))}
          </View>
        </StepSlide>

        <StepSlide
          back={back}
          canContinue
          index={9}
          next={next}
          title="How many days per week?"
          subtitle="We'll shape your training week around this."
          width={width}
        >
          <View style={styles.optionList}>
            {dayOptions.map((option) => (
              <OptionRow
                key={option}
                active={daysPerWeek === option}
                label={`${option} days`}
                onPress={() => {
                  setDaysPerWeek(option);
                  next();
                }}
                sub={daysPerWeekSub(option)}
                weekDots={option}
              />
            ))}
          </View>
        </StepSlide>

        <View style={[styles.slide, { width }]}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.authSlideScroll}
            contentContainerStyle={styles.authSlideScrollContent}
          >
            <View style={styles.authSlideMain}>
              <Text style={styles.authTitle}>
                {isReviewMode && !isReviewAuthSlide
                  ? "Review\nYour Setup"
                  : authMode === "login"
                    ? "Welcome\nBack"
                    : "Save\nYour Setup"}
                <Text style={styles.authDot}>.</Text>
              </Text>
              <Text style={styles.authSub}>
                {isReviewMode && !isReviewAuthSlide
                  ? "Make any changes you want, then continue to Instagram."
                  : authMode === "login"
                  ? "Log in to pick up where you left off."
                  : "Create an account so your imports and progress sync everywhere."}
              </Text>

              {isReviewMode && !isReviewAuthSlide ? null : (
                <View style={styles.tabs}>
                  <Pressable onPress={() => onSelectMode("signup")} style={[styles.tab, authMode === "signup" && styles.tabActive]}>
                    <Text style={[styles.tabText, authMode === "signup" && styles.tabTextActive]}>Sign Up</Text>
                  </Pressable>
                  <Pressable onPress={() => onSelectMode("login")} style={[styles.tab, authMode === "login" && styles.tabActive]}>
                    <Text style={[styles.tabText, authMode === "login" && styles.tabTextActive]}>Log In</Text>
                  </Pressable>
                </View>
              )}

              <View style={styles.authCard}>
                {!(isReviewMode && !isReviewAuthSlide) && isAppleAvailable ? (
                  <>
                    <AppleSignInButton
                      disabled={isSubmitting || isAppleSubmitting}
                      onPress={onAppleSignIn}
                      themeMode={themeMode}
                    />
                    <View style={styles.orRow}>
                      <View style={styles.orLine} />
                      <Text style={styles.orText}>or</Text>
                      <View style={styles.orLine} />
                    </View>
                  </>
                ) : null}

                {authMode === "signup" ? (
                  <Field
                    icon="person-outline"
                    label="Full Name"
                    onChangeText={setFullName}
                    placeholder="Alex Rivera"
                    value={fullName}
                  />
                ) : null}

                <Field
                  icon="call-outline"
                  keyboardType="phone-pad"
                  label="Phone Number"
                  onChangeText={setPhoneNumber}
                  placeholder="+1 (555) 000-0000"
                  value={phoneNumber}
                />

                {notice ? (
                  <View style={styles.noticeCard}>
                    <Text style={styles.noticeText}>{notice}</Text>
                  </View>
                ) : null}
                {error ? (
                  <View style={styles.errorCard}>
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}

                <Pressable
                  disabled={!canSubmit}
                  onPress={handleSubmit}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    !canSubmit && styles.submitBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  {isSubmitting ? (
                    <>
                      <ActivityIndicator color={colors.buttonText} size="small" />
                      <Text style={styles.submitBtnText}>
                        {isReviewMode && !isReviewAuthSlide
                          ? "Continuing"
                          : "Sending Code"}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.submitBtnText}>
                        {isReviewMode && !isReviewAuthSlide
                          ? "Continue"
                          : "Send Code"}
                      </Text>
                      <Ionicons color={colors.buttonText} name="arrow-forward" size={18} />
                    </>
                  )}
                </Pressable>
              </View>
            </View>
            <Text style={styles.legal}>
              <Text
                accessibilityRole="link"
                onPress={() => void Linking.openURL(PRIVACY_URL)}
                style={{ color: colors.accent, textDecorationLine: "underline" }}
              >
                Privacy Policy
              </Text>
              {" & "}
              <Text
                accessibilityRole="link"
                onPress={() => void Linking.openURL(TERMS_URL)}
                style={{ color: colors.accent, textDecorationLine: "underline" }}
              >
                Terms
              </Text>
            </Text>
          </ScrollView>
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
    <Modal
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
    </Modal>
  );
}

function StepSlide({
  back,
  canContinue,
  children,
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
  canContinue: boolean;
  children: ReactNode;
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
  const { height: stepWindowHeight } = useWindowDimensions();
  const onboardingTight = stepWindowHeight < 720;
  return (
    <View style={[styles.slide, { width }]}>
      <View
        style={[
          styles.stepSlide,
          compact && styles.stepSlideCompact,
          onboardingTight && styles.stepSlideTight,
        ]}
      >
        <View style={styles.progressShell}>
          <Text translate={false} style={styles.progressText}>
            {index} / {ONBOARDING_STEP_COUNT}
          </Text>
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
}: {
  label: string;
  onPress: () => void;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
      <Ionicons color={colors.text} name="log-in-outline" size={18} />
    </Pressable>
  );
}

function TikTokAction({
  icon,
  iconSize = 30,
  label,
  labelStyle,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconSize?: number;
  label: string;
  labelStyle?: TextStyle;
}) {
  const { styles } = useAuthTheme();
  return (
    <View style={styles.tiktokAction}>
      <Ionicons color="#FFFFFF" name={icon} size={iconSize} />
      <Text style={[styles.tiktokActionText, labelStyle]}>{label}</Text>
    </View>
  );
}

function ShareAppButton({
  color,
  icon,
  label,
}: {
  color: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
}) {
  const { styles } = useAuthTheme();
  return (
    <View style={styles.shareAppButton}>
      <View style={[styles.shareAppIcon, { backgroundColor: color }]}>
        <Ionicons color="#FFFFFF" name={icon} size={24} />
      </View>
      <Text numberOfLines={2} style={styles.shareAppText}>{label}</Text>
    </View>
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
            <Text style={styles.unitsTitle}>Metric</Text>
            <Text style={styles.unitsHint}>
              {isMetric
                ? "Kilograms and meters"
                : "Pounds and feet / inches"}
            </Text>
          </View>
        </View>
        <View style={styles.unitsSwitchWrap}>
          <Switch
            accessibilityLabel="Metric units"
            accessibilityRole="switch"
            ios_backgroundColor={colors.track}
            onValueChange={(enabled) => {
              onChange(enabled ? "metric" : "imperial");
            }}
            thumbColor={isMetric ? colors.switchThumb : "#FFFFFF"}
            trackColor={{
              false: colors.track,
              true: colors.accent,
            }}
            value={isMetric}
          />
        </View>
      </View>
      <View style={styles.unitsPreviewRow}>
        <UnitPreviewChip active={!isMetric} label="lb" />
        <UnitPreviewChip active={!isMetric} label="ft · in" />
        <View style={styles.unitsPreviewDivider} />
        <UnitPreviewChip active={isMetric} label="kg" />
        <UnitPreviewChip active={isMetric} label="m" />
      </View>
    </View>
  );
}

function UnitPreviewChip({
  active,
  label,
}: {
  active: boolean;
  label: string;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <View style={[styles.unitsPreviewChip, active && styles.unitsPreviewChipActive]}>
      <Text
        style={[
          styles.unitsPreviewChipText,
          active && styles.unitsPreviewChipTextActive,
        ]}
      >
        {label}
      </Text>
    </View>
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

function StatInput({
  decimal = false,
  label,
  onChange,
  placeholder,
  suffix,
  value,
}: {
  decimal?: boolean;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  suffix: string;
  value: string;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <View style={styles.statInputGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.statInputShell}>
        <TextInput
          keyboardType={decimal ? "decimal-pad" : "number-pad"}
          onChangeText={(text) => {
            const sanitized = decimal
              ? text.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1")
              : text.replace(/[^0-9]/g, "");
            onChange(sanitized.slice(0, decimal ? 6 : 5));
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
  icon,
  keyboardType,
  label,
  onChangeText,
  placeholder,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  keyboardType?: "phone-pad";
  label: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  const { colors, styles } = useAuthTheme();
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.fieldShell}>
        <Ionicons color={colors.accent} name={icon} size={18} />
        <TextInput
          autoCapitalize={label === "Full Name" ? "words" : "none"}
          keyboardType={keyboardType}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.inputPlaceholder}
          style={styles.fieldInput}
          value={value}
        />
      </View>
    </View>
  );
}

/**
 * Onboarding-only preview combining the multi-month custom program builder with
 * the calendar scheduling feature. Mirrors `ProgramBuilderCard` +
 * `CustomProgramBuilderModal`'s output: a generated split (e.g. PPL × 2), a
 * program progress bar, and this week dropped onto the calendar with the
 * next session highlighted.
 */
function ProgramScheduleCard() {
  const { colors, styles } = useAuthTheme();

  type ProgramDay = {
    label: string;
    workout: string | null;
    state: "done" | "today" | "queued" | "rest";
  };

  // Classic Push / Pull / Legs × 2 over a Mon-first week, with Thursday as
  // the rest day — matches the 6-day default in `getDefaultProgramWeekdays`.
  const programDays: ProgramDay[] = [
    { label: "M", workout: "Push", state: "done" },
    { label: "T", workout: "Pull", state: "done" },
    { label: "W", workout: "Legs", state: "today" },
    { label: "T", workout: null, state: "rest" },
    { label: "F", workout: "Push", state: "queued" },
    { label: "S", workout: "Pull", state: "queued" },
    { label: "S", workout: "Legs", state: "queued" },
  ];

  return (
    <View style={styles.programCard}>
      <View style={styles.programHeader}>
        <View style={styles.programEyebrowRow}>
          <MaterialCommunityIcons
            color={colors.accent}
            name="target"
            size={14}
          />
          <Text style={styles.programEyebrow}>Multi-month program</Text>
        </View>
        <View style={styles.programWeekBadge}>
          <Text style={styles.programWeekBadgeText}>Month 2</Text>
        </View>
      </View>

      <Text style={styles.programSplit}>Push / Pull / Legs × 2</Text>
      <Text style={styles.programMeta}>6 days a week, built from your goals</Text>

      <View style={styles.programProgressTrack}>
        <View style={[styles.programProgressFill, { width: "30%" }]} />
      </View>

      <View style={styles.programInnerDivider} />

      <View style={styles.programCalendarHeader}>
        <Text style={styles.programCalendarCaps}>This week</Text>
        <View style={styles.programLegendRow}>
          <View style={styles.programLegendItem}>
            <View style={[styles.programLegendDot, { backgroundColor: colors.accent }]} />
            <Text style={styles.programLegendText}>Scheduled</Text>
          </View>
          <View style={styles.programLegendItem}>
            <View style={[styles.programLegendDot, styles.programLegendDotRest]} />
            <Text style={styles.programLegendText}>Rest</Text>
          </View>
        </View>
      </View>

      <View style={styles.programWeekRow}>
        {programDays.map((day, index) => {
          const isToday = day.state === "today";
          const isDone = day.state === "done";
          const isRest = day.state === "rest";
          return (
            <View
              key={`${day.label}-${index}`}
              style={[
                styles.programDay,
                isDone && styles.programDayDone,
                isToday && styles.programDayToday,
                isRest && styles.programDayRest,
              ]}
            >
              <Text
                style={[
                  styles.programDayLetter,
                  isToday && styles.programDayLetterToday,
                  isDone && styles.programDayLetterDone,
                ]}
              >
                {day.label}
              </Text>
              {day.workout ? (
                <Text
                  style={[
                    styles.programDayWorkout,
                    isToday && styles.programDayWorkoutToday,
                    isDone && styles.programDayWorkoutDone,
                  ]}
                  numberOfLines={1}
                >
                  {day.workout}
                </Text>
              ) : (
                <Text style={styles.programDayRestText}>·</Text>
              )}
              {isDone ? (
                <View style={styles.programDayCheck}>
                  <Ionicons color={colors.onAccent} name="checkmark" size={9} />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      <View style={styles.programTodayCard}>
        <View style={styles.programTodayIcon}>
          <Ionicons color={colors.onAccent} name="barbell" size={16} />
        </View>
        <View style={styles.programTodayCopy}>
          <Text style={styles.programTodayKicker}>Up next · Today</Text>
          <Text style={styles.programTodayTitle}>Legs · Session 1</Text>
          <Text style={styles.programTodayMeta}>6:30 PM · 5 exercises</Text>
        </View>
        <View style={styles.programTodayBadge}>
          <Ionicons color={colors.accent} name="notifications" size={11} />
          <Text style={styles.programTodayBadgeText}>Reminder set</Text>
        </View>
      </View>
    </View>
  );
}

/**
 * Onboarding-only preview combining a live `react-native-body-highlighter`
 * recovery silhouette with a mocked Personal Coach exchange. The chat
 * deliberately references the recovery state visible in the body figure so
 * users understand the coach is recovery-aware before they sign up.
 */
function CoachRecoveryPreview() {
  const { colors, styles } = useAuthTheme();
  const { height: previewWindowHeight, width: previewWindowWidth } =
    useWindowDimensions();
  // Tall phones (Plus / Pro Max) get a second chat exchange. Standard / compact
  // phones (anything ≤ 850pt) stay at one exchange so the whole card fits
  // without scrolling — the slide intentionally hides the slide-level scroll.
  const showSecondExchange = previewWindowHeight >= 850;

  type DemoMuscleSlug =
    | "chest"
    | "deltoids"
    | "biceps"
    | "triceps"
    | "abs"
    | "obliques"
    | "forearm"
    | "quadriceps";

  type DemoSlot = {
    slug: DemoMuscleSlug;
    stage: Exclude<RecoveryStage, "ready">;
  };

  // Mocked recovery snapshot: yesterday's push (chest / triceps / shoulders /
  // abs) still cooking, Monday's pull (biceps / forearms) trainable, legs
  // fully recovered. Matches the chat reply below so the demo reads cleanly.
  const demoSlots: DemoSlot[] = [
    { slug: "chest", stage: "recovering" },
    { slug: "deltoids", stage: "recovering" },
    { slug: "triceps", stage: "recovering" },
    { slug: "abs", stage: "recovering" },
    { slug: "obliques", stage: "recovering" },
    { slug: "biceps", stage: "trainable" },
    { slug: "forearm", stage: "trainable" },
  ];

  const bodyData = useMemo<ExtendedBodyPart[]>(
    () =>
      demoSlots.map((slot) => ({
        slug: slot.slug as Slug,
        color: RECOVERY_STAGE_META[slot.stage].color,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Same column scale logic as RecoveryMapScreen but tuned for a compact
  // figure alongside the recovery summary list. Kept small so the whole card
  // (map + chat) fits on one screen without scrolling.
  const bodyColumnWidth = Math.max(88, Math.min(118, previewWindowWidth * 0.27));
  const bodyScale = Math.max(0.44, Math.min(0.6, bodyColumnWidth / 200));

  const recoveringRows: Array<{
    label: string;
    detail: string;
    stage: Exclude<RecoveryStage, "ready">;
  }> = [
    { label: "Chest", detail: "18h", stage: "recovering" },
    { label: "Triceps", detail: "18h", stage: "recovering" },
    { label: "Biceps", detail: "54h", stage: "trainable" },
  ];

  const freshSummary = `${RECOVERY_MUSCLE_LABELS.back}, legs · ready`;

  const defaultBodyFill = colors.isDark ? "#1F1D1B" : "#E5ECF7";
  const defaultBodyStroke = colors.isDark ? "#3A3631" : "#C9D5E6";

  return (
    <View style={styles.coachPreviewCard}>
      <View style={styles.coachPreviewMapSection}>
        <View style={styles.coachPreviewSectionHeader}>
          <View style={styles.coachPreviewEyebrowRow}>
            <Ionicons color={colors.accent} name="pulse" size={13} />
            <Text style={styles.coachPreviewEyebrow}>Recovery map</Text>
          </View>
          <View style={styles.coachPreviewLiveDot}>
            <View style={styles.coachPreviewLiveDotInner} />
            <Text style={styles.coachPreviewLiveText}>Live</Text>
          </View>
        </View>

        <View style={styles.coachPreviewMapRow}>
          <View style={[styles.coachPreviewBodyColumn, { width: bodyColumnWidth }]}>
            <Body
              border={defaultBodyStroke}
              data={bodyData}
              defaultFill={defaultBodyFill}
              defaultStroke={defaultBodyStroke}
              gender="male"
              scale={bodyScale}
              side="front"
            />
          </View>

          <View style={styles.coachPreviewMusclesColumn}>
            {recoveringRows.map((row) => {
              const meta = RECOVERY_STAGE_META[row.stage];
              return (
                <View key={row.label} style={styles.coachPreviewMuscleRow}>
                  <View
                    style={[
                      styles.coachPreviewMuscleDot,
                      { backgroundColor: meta.color },
                    ]}
                  />
                  <Text style={styles.coachPreviewMuscleLabel} numberOfLines={1}>
                    {row.label}
                  </Text>
                  <Text style={styles.coachPreviewMuscleDetail} numberOfLines={1}>
                    {row.detail}
                  </Text>
                </View>
              );
            })}
            <View style={styles.coachPreviewFreshRow}>
              <Ionicons
                color={colors.success}
                name="checkmark-circle"
                size={12}
              />
              <Text style={styles.coachPreviewFreshText} numberOfLines={1}>
                {freshSummary}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.coachPreviewDivider} />

      <View style={styles.coachPreviewChatSection}>
        <View style={styles.coachPreviewSectionHeader}>
          <View style={styles.coachPreviewEyebrowRow}>
            <View style={styles.coachPreviewStatusDot} />
            <Text style={styles.coachPreviewChatTitle}>Personal coach</Text>
          </View>
          <Text style={styles.coachPreviewChatHint}>Sees your recovery</Text>
        </View>

        <View style={styles.coachPreviewMessages}>
          <View style={styles.coachPreviewUserRow}>
            <View style={styles.coachPreviewUserBubble}>
              <Text style={styles.coachPreviewUserText}>
                What should I train today?
              </Text>
            </View>
          </View>

          <View style={styles.coachPreviewAssistantRow}>
            <View style={styles.coachPreviewAssistantBubble}>
              <Text style={styles.coachPreviewAssistantText}>
                Chest, triceps, and shoulders are still cooking from yesterday
                (~<Text style={styles.coachPreviewAssistantBold}>62%</Text>).
                Back and legs are{" "}
                <Text style={styles.coachPreviewAssistantBold}>ready</Text>.
                Pull or quad day fits.{" "}
                <Text style={styles.coachPreviewCitation}>[1]</Text>
              </Text>
            </View>
          </View>

          {showSecondExchange ? (
            <>
              <View style={styles.coachPreviewUserRow}>
                <View style={styles.coachPreviewUserBubble}>
                  <Text style={styles.coachPreviewUserText}>
                    Build me a 30-min pull session.
                  </Text>
                </View>
              </View>

              <View style={styles.coachPreviewAssistantRow}>
                <View style={styles.coachPreviewAssistantBubble}>
                  <Text style={styles.coachPreviewAssistantText}>
                    Lat pulldown{" "}
                    <Text style={styles.coachPreviewAssistantBold}>3×10</Text>,
                    barbell row{" "}
                    <Text style={styles.coachPreviewAssistantBold}>3×8</Text>,
                    face pull{" "}
                    <Text style={styles.coachPreviewAssistantBold}>3×12</Text>.
                    Keep RIR 1-2. Biceps are trainable, not fully recovered yet.{" "}
                    <Text style={styles.coachPreviewCitation}>[2]</Text>
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function createAuthStyles(colors: AuthColors) {
  return StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  carousel: {
    flex: 1,
  },
  slide: {
    flex: 1,
  },
  welcome: {
    backgroundColor: colors.welcomeBackground,
    flex: 1,
    justifyContent: "space-between",
    paddingBottom: Platform.OS === "ios" ? 24 : 18,
    paddingHorizontal: 24,
    paddingTop: Platform.OS === "ios" ? 28 : 22,
  },
  centerCopy: {
    alignItems: "flex-start",
    gap: 12,
    marginTop: 0,
    width: "100%",
  },
  wordmark: {
    color: colors.text,
    fontFamily: F.black,
    fontSize: 28,
    letterSpacing: 0,
    lineHeight: 32,
  },
  wordmarkAccent: {
    color: colors.accent,
  },
  welcomeTitleLine: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 38,
    letterSpacing: 0,
    lineHeight: 42,
    textAlign: "left",
    width: "100%",
  },
  welcomeTitleAccentLine: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 38,
    letterSpacing: 0,
    lineHeight: 42,
    textAlign: "left",
    width: "100%",
  },
  welcomeAccent: {
    color: colors.accent,
    fontFamily: F.display,
  },
  welcomeVideoStage: {
    alignItems: "center",
    flex: 1,
    flexBasis: 0,
    justifyContent: "center",
    maxHeight: 438,
    minHeight: 220,
    width: "100%",
  },
  welcomeVideoCard: {
    aspectRatio: 306 / 438,
    backgroundColor: "transparent",
    borderRadius: 0,
    height: "100%",
    maxWidth: 306,
    overflow: "hidden",
  },
  welcomeVideo: {
    height: "100%",
    width: "100%",
  },
  welcomeVideoScrim: {
    ...StyleSheet.absoluteFillObject,
  },
  bodyText: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 15,
    lineHeight: 22,
    textAlign: "left",
  },
  bottomStack: {
    gap: 8,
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
    borderRadius: 28,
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
  welcomeTrust: {
    color: colors.textSecondary,
    fontFamily: F.medium,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
  welcomeLegal: {
    color: colors.textMuted,
    fontFamily: F.medium,
    fontSize: 10,
    textAlign: "center",
  },
  secondaryButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 50,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "transparent",
    paddingHorizontal: 16,
  },
  secondaryButtonText: {
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 15,
  },
  stepSlide: {
    backgroundColor: colors.stepBackground,
    flex: 1,
    gap: 14,
    paddingBottom: Platform.OS === "ios" ? 24 : 20,
    paddingHorizontal: 24,
    paddingTop: 6,
    position: "relative",
  },
  stepSlideCompact: {
    gap: 10,
  },
  stepSlideTight: {
    gap: 8,
    paddingBottom: Platform.OS === "ios" ? 16 : 14,
  },
  progressShell: {
    gap: 6,
  },
  progressText: {
    color: colors.accent,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.8,
    textTransform: "uppercase",
  },
  progressTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: colors.surfaceMuted,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: colors.accent,
  },
  stepHeader: {
    gap: 10,
  },
  stepTitle: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 36,
    letterSpacing: -1,
    lineHeight: 39,
    textAlign: "left",
  },
  stepTitleTight: {
    fontSize: 28,
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  stepSubtitleTight: {
    fontSize: 14,
    lineHeight: 20,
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
    justifyContent: "center",
    paddingBottom: 8,
    paddingTop: 4,
  },
  stepBodyScrollContentCompact: {
    justifyContent: "flex-start",
  },
  footer: {
    flexDirection: "row",
    gap: 10,
  },
  backButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceMuted,
  },
  primaryButton: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 999,
    flex: 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 58,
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
    gap: 10,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 16,
    marginBottom: 12,
  },
  birthDateRow: {
    flexDirection: "row",
    gap: 10,
  },
  ageCard: {
    alignItems: "center",
    gap: 12,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingVertical: 20,
    overflow: "hidden",
  },
  ageWheelWindow: {
    height: 84,
    justifyContent: "center",
    width: "100%",
  },
  ageWheelCenter: {
    alignSelf: "center",
    backgroundColor: colors.accentSoft,
    borderColor: colors.accentBorderStrong,
    borderRadius: 18,
    borderWidth: 1,
    height: 62,
    position: "absolute",
    width: AGE_ITEM_WIDTH,
  },
  ageRow: {
    gap: AGE_ITEM_GAP,
    alignItems: "center",
  },
  ageWheelItem: {
    width: AGE_ITEM_WIDTH,
    height: 58,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    opacity: 0.42,
  },
  ageWheelItemActive: {
    opacity: 1,
  },
  ageWheelText: {
    color: colors.textMuted,
    fontFamily: F.black,
    fontSize: 18,
    lineHeight: 22,
  },
  ageWheelTextActive: {
    color: colors.accent,
    fontSize: 26,
    lineHeight: 30,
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
    borderRadius: 20,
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
    borderRadius: 28,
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
    minHeight: 78,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
  },
  optionRowActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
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
    width: 24,
    height: 24,
    borderRadius: 999,
    borderWidth: 2,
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
    borderRadius: 14,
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
    borderRadius: 12,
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
  goalChip: {
    width: "48%",
    minHeight: 62,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    padding: 12,
  },
  goalChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  goalText: {
    flex: 1,
    color: colors.text,
    fontFamily: F.black,
    fontSize: 13,
    lineHeight: 17,
  },
  goalTextActive: {
    color: colors.onAccent,
  },
  statsCard: {
    gap: 16,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 18,
  },
  measurementsStack: {
    gap: 16,
  },
  settingToggleRow: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: 18,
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
    borderRadius: 12,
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
    borderRadius: 22,
    borderWidth: 1,
    gap: 14,
    padding: 16,
  },
  unitsHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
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
    borderRadius: 14,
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
  unitsSwitchWrap: {
    flexShrink: 0,
    justifyContent: "center",
  },
  unitsPreviewRow: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 14,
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
  },
  usernameCard: {
    gap: 10,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 18,
  },
  usernameInputShell: {
    minHeight: 58,
    borderRadius: 18,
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
    color: colors.text,
    fontFamily: F.bold,
    fontSize: 18,
    paddingVertical: 12,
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
    minHeight: 54,
    borderRadius: 15,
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
    fontSize: 18,
    paddingVertical: 12,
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
    borderRadius: 18,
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
    borderRadius: 16,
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
    borderRadius: 22,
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
    borderRadius: 24,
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
    borderRadius: 17,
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
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: "row",
    gap: 9,
    minHeight: 51,
    paddingHorizontal: 10,
  },
  importedExerciseIcon: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 12,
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
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 18,
  },
  coachPreviewCard: {
    alignSelf: "stretch",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 22,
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
    borderRadius: 14,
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
    borderRadius: 14,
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
    borderRadius: 22,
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
    borderRadius: 12,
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
    borderRadius: 16,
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
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceMuted,
  },
  calendarDayTight: {
    minHeight: 50,
    borderRadius: 12,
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
    borderRadius: 16,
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
    borderRadius: 18,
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
    borderRadius: 18,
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
  authSlideScroll: {
    backgroundColor: colors.authBackground,
    flex: 1,
  },
  authSlideScrollContent: {
    flexGrow: 1,
    justifyContent: "space-between",
    paddingBottom: 36,
    paddingHorizontal: 28,
    paddingTop: Platform.OS === "ios" ? 56 : 36,
  },
  authSlideMain: {
    flexShrink: 0,
  },
  authTitle: {
    color: colors.text,
    fontFamily: F.display,
    fontSize: 52,
    letterSpacing: -1.6,
    lineHeight: 52,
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
    marginTop: 12,
  },
  tabs: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: 16,
    flexDirection: "row",
    marginTop: 24,
    padding: 4,
  },
  tab: {
    alignItems: "center",
    borderRadius: 12,
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
  },
  tabActive: {
    backgroundColor: colors.accent,
  },
  tabText: {
    color: colors.textMuted,
    fontFamily: F.extraBold,
    fontSize: 14,
  },
  tabTextActive: {
    color: colors.onAccent,
  },
  authCard: {
    backgroundColor: colors.surface,
    borderRadius: 26,
    borderColor: colors.border,
    borderWidth: 1,
    gap: 16,
    marginTop: 20,
    padding: 22,
  },
  orRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  orLine: {
    backgroundColor: colors.border,
    flex: 1,
    height: 1,
  },
  orText: {
    color: colors.textMuted,
    fontFamily: F.extraBold,
    fontSize: 11,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  fieldGroup: {
    gap: 7,
  },
  fieldShell: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: 14,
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
  },
  noticeCard: {
    backgroundColor: colors.noticeSoft,
    borderRadius: 14,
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
    borderRadius: 14,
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
    backgroundColor: colors.accent,
    borderRadius: 14,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 56,
    paddingHorizontal: 16,
  },
  submitBtnDisabled: {
    opacity: 0.45,
  },
  submitBtnText: {
    color: colors.buttonText,
    fontFamily: F.black,
    fontSize: 17,
    letterSpacing: 0.3,
  },
  legal: {
    color: colors.textFaint,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.4,
    textAlign: "center",
    textTransform: "uppercase",
  },
  });
}
