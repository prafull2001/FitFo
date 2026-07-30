import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { FitFoModal } from "../../lib/appInsets";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { hapticLightTap } from "../../lib/haptics";
import * as ImagePicker from "expo-image-picker";
import {
  RecordingPresets,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";

import { Text } from "../LocalizedText";
import { F } from "../../lib/fonts";
import {
  askNutritionAi,
  createSavedNutritionMeal,
  getNutritionFoodDetails,
  listSavedNutritionMeals,
  logClientNutritionBatch,
  parseNutritionPhoto,
  searchNutritionFoods,
  touchSavedNutritionMeal,
  transcribeNutritionSpeech,
  updateClientNutritionLog,
} from "../../lib/api";
import {
  buildMealFromFood,
  buildMealFromFoodDetails,
  buildMealFromSavedMeal,
  buildParsedMealFromAiResult,
  buildQuickAddMeal,
  cloneMealForReuse,
  formatMacroSummary,
  loadRecentParsedMeals,
  nudgeMealMacro,
  removeMealItem,
  roundMacro,
  saveRecentParsedMeal,
  savedMealPayloadFromParsed,
  setMealMacro,
  toNutritionLogInputs,
  withMealTotals,
  type MacroEstimate,
  type ParsedMeal,
} from "../../lib/nutritionMealLogging";
import { getTheme, type ThemeMode } from "../../theme";
import { barcodeLookupQueries } from "../../lib/normalizeFoodBarcode";
import type {
  NutritionFoodDetails,
  NutritionFoodItem,
  NutritionLogEntry,
  NutritionSavedMeal,
} from "../../types";

type LogMode = "scan" | "describe" | "search" | "portion" | "saved" | "review";

export type FoodLoggingInitialMode =
  | "scan"
  | "describe"
  | "search"
  | "saved"
  | "barcode"
  | "quick_add";

const SPEECH_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
};

const MEAL_EXAMPLES = [
  "150g chicken, rice, broccoli",
  "2 eggs, avocado toast, coffee",
  "Greek yogurt, banana, peanut butter",
];

const MACRO_COLORS = {
  protein: "#F87171",
  carbs: "#60A5FA",
  fat: "#FBBF24",
} as const;

type PhotoAsset = { uri: string; mimeType?: string; fileName?: string };

type FoodBarcodeScanModalComponent = ComponentType<{
  visible: boolean;
  onClose: () => void;
  onScanned: (value: string) => void;
  themeMode?: ThemeMode;
  embedded?: boolean;
}>;

interface FoodLoggingModalProps {
  accessToken: string;
  clientId?: string | null;
  commonFoods?: NutritionFoodItem[];
  quickFoods?: NutritionFoodItem[];
  /** Prefill review when opening from hub recent / plan slot edit. */
  initialMeal?: ParsedMeal | null;
  /** Jump straight into a logging path (from the nutrition FAB menu). */
  initialMode?: FoodLoggingInitialMode | null;
  /** When set, submit PATCHes this log instead of creating new rows. */
  editingLogId?: string | null;
  /** ISO date to attach to the log (defaults to today on the server). */
  logDate?: string | null;
  /**
   * When set, review submits into the parent composer instead of logging to
   * today (used by Create Saved Meal → Add food).
   */
  composeMode?: boolean;
  onCompose?: (meal: ParsedMeal) => void;
  themeMode?: ThemeMode;
  visible: boolean;
  onClose: () => void;
  onLogged: (log?: NutritionLogEntry | NutritionLogEntry[]) => Promise<void> | void;
}

function lightTap() {
  hapticLightTap();
}

function canLog(macros: MacroEstimate): boolean {
  return macros.calories > 0 || macros.protein > 0 || macros.carbs > 0 || macros.fat > 0;
}

export function FoodLoggingModal({
  accessToken,
  clientId = null,
  commonFoods = [],
  quickFoods = [],
  initialMeal = null,
  initialMode = null,
  editingLogId = null,
  logDate = null,
  composeMode = false,
  onCompose,
  themeMode = "dark",
  visible,
  onClose,
  onLogged,
}: FoodLoggingModalProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const { height: windowHeight } = useWindowDimensions();
  const describeInputHeight = Math.max(96, Math.min(150, windowHeight * 0.15));

  const [mode, setMode] = useState<LogMode>("scan");
  const [mealText, setMealText] = useState("");
  const [meal, setMeal] = useState<ParsedMeal | null>(null);
  const [recentMeals, setRecentMeals] = useState<ParsedMeal[]>([]);
  const [savedMeals, setSavedMeals] = useState<NutritionSavedMeal[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzingLabel, setAnalyzingLabel] = useState("Reading your meal…");
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NutritionFoodItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [portionFood, setPortionFood] = useState<NutritionFoodDetails | null>(null);
  const [portionBusyId, setPortionBusyId] = useState<string | null>(null);
  const [photoAsset, setPhotoAsset] = useState<PhotoAsset | null>(null);
  // Optional free-text hint the user adds to steer the photo macro estimate
  // (e.g. "grilled chicken, brown rice, ~8oz"). Passed to the vision model.
  const [photoHint, setPhotoHint] = useState("");
  const [barcodeScanVisible, setBarcodeScanVisible] = useState(false);
  const [BarcodeScanModal, setBarcodeScanModal] =
    useState<FoodBarcodeScanModalComponent | null>(null);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const [quickLoggingId, setQuickLoggingId] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqId = useRef(0);
  const appliedInitialKey = useRef<string | null>(null);
  const appliedInitialModeKey = useRef<string | null>(null);

  const refreshRecentMeals = useCallback(async () => {
    setRecentMeals(await loadRecentParsedMeals(clientId));
  }, [clientId]);

  const refreshSavedMeals = useCallback(async () => {
    try {
      const { meals } = await listSavedNutritionMeals(accessToken);
      setSavedMeals(meals ?? []);
    } catch {
      setSavedMeals([]);
    }
  }, [accessToken]);

  useEffect(() => {
    if (visible) {
      void refreshRecentMeals();
      void refreshSavedMeals();
    } else {
      appliedInitialKey.current = null;
      appliedInitialModeKey.current = null;
    }
  }, [refreshRecentMeals, refreshSavedMeals, visible]);

  useEffect(() => {
    if (!barcodeScanVisible || BarcodeScanModal) return;
    void import("./FoodBarcodeScanModal")
      .then((mod) => setBarcodeScanModal(() => mod.FoodBarcodeScanModal))
      .catch(() => {
        setBarcodeScanVisible(false);
        Alert.alert(
          "Barcode scanner unavailable",
          "Camera scanning isn't available in this build yet. Try search or photo instead.",
        );
      });
  }, [BarcodeScanModal, barcodeScanVisible]);

  useEffect(() => {
    if (!visible || !initialMeal) return;
    const key = initialMeal.id;
    if (appliedInitialKey.current === key) return;
    appliedInitialKey.current = key;
    setMeal(cloneMealForReuse(initialMeal));
    setMealText(initialMeal.rawInput || initialMeal.name || "");
    setAnalyzing(false);
    setMode("review");
    setParseError(null);
  }, [initialMeal, visible]);

  useEffect(() => {
    if (!visible || initialMeal || !initialMode) return;
    const key = initialMode;
    if (appliedInitialModeKey.current === key) return;
    appliedInitialModeKey.current = key;

    setParseError(null);
    setSavedNotice(null);
    setAnalyzing(false);

    if (key === "barcode") {
      setMode("search");
      setBarcodeScanVisible(true);
      return;
    }
    if (key === "quick_add") {
      const quick = buildQuickAddMeal({ name: "" });
      setMeal(cloneMealForReuse(quick));
      setMealText("");
      setMode("review");
      return;
    }
    if (key === "search") {
      setSearchQuery("");
      setSearchResults([]);
      setSearching(false);
      setSearchError(false);
    }
    setMode(key);
  }, [initialMeal, initialMode, visible]);

  useEffect(() => {
    if (!visible || mode !== "search") return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const q = searchQuery.trim();
    if (!q) {
      setSearching(false);
      setSearchError(false);
      setSearchResults([]);
      return;
    }
    const reqId = searchReqId.current + 1;
    searchReqId.current = reqId;
    const controller = new AbortController();
    setSearching(true);
    setSearchError(false);
    searchTimer.current = setTimeout(() => {
      void searchNutritionFoods(accessToken, q, { signal: controller.signal })
        .then((res) => {
          if (searchReqId.current !== reqId) return;
          setSearchResults(res.foods);
          setSearchError(false);
        })
        .catch(() => {
          if (searchReqId.current !== reqId) return;
          setSearchResults([]);
          setSearchError(true);
        })
        .finally(() => {
          if (searchReqId.current !== reqId) return;
          setSearching(false);
        });
    }, 220);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      controller.abort();
    };
  }, [accessToken, mode, searchQuery, searchNonce, visible]);

  const resetModal = () => {
    setMode("scan");
    setMealText("");
    setMeal(null);
    setParseError(null);
    setSavedNotice(null);
    setAnalyzing(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearching(false);
    setSearchError(false);
    setPortionFood(null);
    setPortionBusyId(null);
    setPhotoAsset(null);
    setPhotoHint("");
    setBarcodeScanVisible(false);
    setBarcodeBusy(false);
    setQuickLoggingId(null);
  };

  const close = () => {
    resetModal();
    onClose();
  };

  // ── AI describe / voice ──────────────────────────────────────────────────
  const runParse = useCallback(
    async (text: string, returnMode: LogMode) => {
      const trimmed = text.trim();
      if (!trimmed) {
        setParseError("Type a meal first.");
        return;
      }
      setMode("review");
      setMeal(null);
      setAnalyzing(true);
      setAnalyzingLabel("Breaking down foods…");
      setParseError(null);
      setSavedNotice(null);
      try {
        const res = await askNutritionAi(accessToken, trimmed, "parse_meal");
        if (res.mode !== "parse_meal") {
          setParseError("Could not read that meal. Try again.");
          setMode(returnMode);
          return;
        }
        const parsedMeal = buildParsedMealFromAiResult(res.result, trimmed);
        if (!parsedMeal.items.length) {
          setParseError("Could not split that into foods. Try search or a clearer description.");
          setMode(returnMode);
          return;
        }
        setMeal(parsedMeal);
      } catch {
        setParseError("Could not parse that meal. Try search or describe it differently.");
        setMode(returnMode);
      } finally {
        setAnalyzing(false);
      }
    },
    [accessToken],
  );

  // ── Photo scan ───────────────────────────────────────────────────────────
  const pickPhoto = async (source: "camera" | "library") => {
    setParseError(null);
    const permission =
      source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        source === "camera" ? "Camera access needed" : "Photos access needed",
        "FitFo needs access to snap or pick meal photos. Turn it on for FitFo in Settings.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Open Settings", onPress: () => void Linking.openSettings() },
        ],
      );
      return;
    }
    const picked =
      source === "camera"
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.7,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.7,
          });
    const asset = picked.assets?.[0];
    if (picked.canceled || !asset?.uri) return;
    setPhotoAsset({
      uri: asset.uri,
      mimeType: asset.mimeType ?? "image/jpeg",
      fileName: asset.fileName ?? undefined,
    });
  };

  const choosePhotoSource = () => {
    Alert.alert("Scan a meal", "Snap your meal or pick an existing photo.", [
      { text: "Take photo", onPress: () => void pickPhoto("camera") },
      { text: "Choose from library", onPress: () => void pickPhoto("library") },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const analyzePhoto = async () => {
    if (!photoAsset) return;
    setMode("review");
    setMeal(null);
    setAnalyzing(true);
    setAnalyzingLabel("Reading your photo…");
    setParseError(null);
    try {
      const res = await parseNutritionPhoto(accessToken, photoAsset.uri, {
        mimeType: photoAsset.mimeType ?? "image/jpeg",
        fileName: photoAsset.fileName,
        note: photoHint.trim() || undefined,
      });
      const parsedMeal = buildParsedMealFromAiResult(res.result, "Meal photo");
      if (!parsedMeal.items.length) {
        setParseError("Couldn't spot any food in that photo. Try a clearer shot or describe it.");
        setMode("scan");
        return;
      }
      setMeal(parsedMeal);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : "Could not analyze that photo right now.");
      setMode("scan");
    } finally {
      setAnalyzing(false);
    }
  };

  // ── Search + portions ────────────────────────────────────────────────────
  const showMeal = (next: ParsedMeal) => {
    setMeal(next);
    setAnalyzing(false);
    setParseError(null);
    setSavedNotice(null);
    setMode("review");
    setSearchQuery("");
    setSearchResults([]);
    setPortionFood(null);
  };

  const pickSearchFood = async (food: NutritionFoodItem) => {
    setPortionBusyId(food.id);
    setParseError(null);
    try {
      const { food: details } = await getNutritionFoodDetails(accessToken, food.id);
      if (details.portions && details.portions.length > 0) {
        setPortionFood(details);
        setMode("portion");
      } else {
        showMeal(buildMealFromFood(details));
      }
    } catch {
      showMeal(buildMealFromFood(food));
    } finally {
      setPortionBusyId(null);
    }
  };

  const lookupBarcode = async (raw: string) => {
    setMode("review");
    setMeal(null);
    setAnalyzing(true);
    setAnalyzingLabel("Looking up barcode…");
    setBarcodeBusy(true);
    setParseError(null);
    try {
      let match: NutritionFoodItem | null = null;
      for (const query of barcodeLookupQueries(raw)) {
        const { foods } = await searchNutritionFoods(accessToken, query);
        if (foods?.length) {
          match = foods[0];
          break;
        }
      }
      if (!match) {
        const digits = raw.replace(/\D/g, "");
        setParseError(
          digits
            ? `No food found for barcode ${digits}. Try search or describe the meal.`
            : "Couldn't read that barcode. Try again.",
        );
        return;
      }
      try {
        const { food: details } = await getNutritionFoodDetails(accessToken, match.id);
        setMeal(buildMealFromFood(details));
      } catch {
        setMeal(buildMealFromFood(match));
      }
    } catch {
      setParseError("Couldn't look up that barcode right now.");
    } finally {
      setBarcodeBusy(false);
      setAnalyzing(false);
    }
  };

  // ── Quick add / reuse ────────────────────────────────────────────────────
  const reuseMeal = (stored: ParsedMeal) => {
    setMeal(cloneMealForReuse(stored));
    setMealText(stored.rawInput || stored.name || "");
    setAnalyzing(false);
    setParseError(null);
    setSavedNotice(null);
    setMode("review");
  };

  const reuseSavedMeal = (saved: NutritionSavedMeal) => {
    setMeal(buildMealFromSavedMeal(saved));
    setMealText(saved.name || "");
    setAnalyzing(false);
    setParseError(null);
    setSavedNotice(null);
    setMode("review");
    void touchSavedNutritionMeal(accessToken, saved.id).catch(() => undefined);
  };

  const logMealNow = async (
    draft: ParsedMeal,
    options?: { touchSavedId?: string },
  ) => {
    const finalMeal = withMealTotals(draft);
    if (!finalMeal.items.length || !canLog(finalMeal.totalMacros)) {
      setParseError(
        composeMode ? "Add at least one food before continuing." : "Add at least one macro before logging.",
      );
      setMeal(finalMeal);
      setMode("review");
      return;
    }
    if (composeMode && onCompose) {
      lightTap();
      onCompose(finalMeal);
      close();
      return;
    }
    const payloads = toNutritionLogInputs(finalMeal, logDate ? { date: logDate } : undefined);
    const { logs: logged } = await logClientNutritionBatch(accessToken, payloads);
    setRecentMeals(await saveRecentParsedMeal(finalMeal, clientId));
    if (options?.touchSavedId) {
      void touchSavedNutritionMeal(accessToken, options.touchSavedId).catch(() => undefined);
    }
    lightTap();
    await onLogged(logged.length === 1 ? logged[0] : logged);
    close();
  };

  const quickLogRecent = async (stored: ParsedMeal) => {
    if (quickLoggingId) return;
    setQuickLoggingId(stored.id);
    try {
      await logMealNow(cloneMealForReuse(stored));
    } catch {
      Alert.alert("Couldn't log meal", "Try again in a moment.");
    } finally {
      setQuickLoggingId(null);
    }
  };

  const quickLogSaved = async (saved: NutritionSavedMeal) => {
    if (quickLoggingId) return;
    setQuickLoggingId(saved.id);
    try {
      await logMealNow(buildMealFromSavedMeal(saved), { touchSavedId: saved.id });
    } catch {
      Alert.alert("Couldn't log meal", "Try again in a moment.");
    } finally {
      setQuickLoggingId(null);
    }
  };

  // ── Review edits ─────────────────────────────────────────────────────────
  const adjustMacro = (key: keyof MacroEstimate, delta: number) => {
    setSavedNotice(null);
    setMeal((current) => (current ? nudgeMealMacro(current, key, delta) : current));
  };

  const setMacro = (key: keyof MacroEstimate, value: number) => {
    setMeal((current) => (current ? setMealMacro(current, key, value) : current));
  };

  const removeReviewItem = (itemId: string) => {
    setSavedNotice(null);
    setMeal((current) => (current ? removeMealItem(current, itemId) : current));
  };

  // ── Submit ───────────────────────────────────────────────────────────────
  const submitMeal = async () => {
    if (!meal || !meal.items.length || !canLog(meal.totalMacros)) {
      setParseError(
        composeMode ? "Add at least one food before continuing." : "Add at least one macro before logging.",
      );
      return;
    }
    const finalMeal = withMealTotals(meal);
    if (composeMode && onCompose) {
      lightTap();
      onCompose(finalMeal);
      close();
      return;
    }
    setSubmitting(true);
    setParseError(null);
    try {
      const payloads = toNutritionLogInputs(finalMeal, logDate ? { date: logDate } : undefined);
      if (editingLogId) {
        const { log } = await updateClientNutritionLog(accessToken, editingLogId, payloads[0]);
        let extras: NutritionLogEntry[] = [];
        if (payloads.length > 1) {
          const { logs } = await logClientNutritionBatch(accessToken, payloads.slice(1));
          extras = logs;
        }
        setRecentMeals(await saveRecentParsedMeal(finalMeal, clientId));
        lightTap();
        await onLogged(extras.length ? [log, ...extras] : log);
        close();
        return;
      }
      const { logs: logged } = await logClientNutritionBatch(accessToken, payloads);
      setRecentMeals(await saveRecentParsedMeal(finalMeal, clientId));
      lightTap();
      await onLogged(logged.length === 1 ? logged[0] : logged);
      close();
    } catch {
      setParseError("Could not add this meal right now.");
    } finally {
      setSubmitting(false);
    }
  };

  const saveMealOnly = async () => {
    if (!meal || !meal.items.length || savedNotice) return;
    try {
      await createSavedNutritionMeal(accessToken, savedMealPayloadFromParsed(meal));
      setRecentMeals(await saveRecentParsedMeal(meal, clientId));
      await refreshSavedMeals();
      setSavedNotice("Saved to your meals.");
    } catch {
      setRecentMeals(await saveRecentParsedMeal(meal, clientId));
      setSavedNotice("Saved on this device.");
    }
  };

  const todayLocal = (() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  })();
  const addLogLabel = composeMode
    ? "Add to meal"
    : !logDate || logDate === todayLocal
      ? "Add to today"
      : "Add to this day";
  const displayedSearchResults = searchQuery.trim()
    ? searchResults
    : [...quickFoods, ...commonFoods].slice(0, 8);

  const headerTitle =
    mode === "scan"
      ? "Scan meal"
      : mode === "describe"
        ? "Describe"
        : mode === "search"
          ? "Search foods"
          : mode === "portion"
            ? "Choose portion"
            : mode === "saved"
              ? "Saved meals"
              : editingLogId
                ? "Edit food"
                : composeMode
                  ? "Add to meal"
                  : "Review";

  const onBack = () => {
    if (mode === "portion") {
      setPortionFood(null);
      setMode("search");
      return;
    }
    close();
  };

  // Avoid mounting a hidden RN Modal under hub overlays — that can blank the
  // parent screen on iOS after Fuel finishes loading.
  if (!visible) {
    return null;
  }

  return (
    <>
      <FitFoModal animationType="slide" onRequestClose={close} presentationStyle="pageSheet" visible>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalRoot}>
          <SafeAreaView style={s.modalRoot}>
            <View style={s.topBar}>
              <Pressable accessibilityLabel="Back" accessibilityRole="button" hitSlop={10} onPress={onBack} style={s.topBarBtn}>
                <Ionicons color={c.textPrimary} name="chevron-back" size={20} />
              </Pressable>
              <Text style={s.topBarTitle}>{headerTitle}</Text>
              <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={10} onPress={close} style={s.topBarBtn}>
                <Ionicons color={c.textSecondary} name="close" size={20} />
              </Pressable>
            </View>

            {mode === "scan" ? (
              <ScanScreen
                photoUri={photoAsset?.uri ?? null}
                onPickPhoto={choosePhotoSource}
                onAnalyze={() => void analyzePhoto()}
                hint={photoHint}
                onChangeHint={(v) => {
                  setPhotoHint(v);
                  setParseError(null);
                }}
                error={parseError}
                styles={s}
                themeMode={themeMode}
              />
            ) : mode === "describe" ? (
              <DescribeScreenWithVoice
                accessToken={accessToken}
                analyzing={analyzing}
                error={parseError}
                inputHeight={describeInputHeight}
                onChange={(v) => {
                  setMealText(v);
                  setParseError(null);
                }}
                onError={setParseError}
                onSubmit={() => void runParse(mealText, "describe")}
                runParse={runParse}
                styles={s}
                themeMode={themeMode}
                value={mealText}
              />
            ) : mode === "search" ? (
              <SearchScreen
                query={searchQuery}
                onQuery={setSearchQuery}
                results={displayedSearchResults}
                searching={searching}
                searchError={searchError}
                onRetry={() => setSearchNonce((n) => n + 1)}
                onPick={(food) => void pickSearchFood(food)}
                busyId={portionBusyId}
                styles={s}
                themeMode={themeMode}
              />
            ) : mode === "portion" && portionFood ? (
              <PortionScreen
                food={portionFood}
                onPick={(portion) => showMeal(buildMealFromFoodDetails(portionFood, portion))}
                styles={s}
                themeMode={themeMode}
              />
            ) : mode === "saved" ? (
              <SavedScreen
                recentMeals={recentMeals}
                savedMeals={savedMeals}
                quickLoggingId={quickLoggingId}
                onEditRecent={reuseMeal}
                onEditSaved={reuseSavedMeal}
                onQuickLogRecent={(meal) => void quickLogRecent(meal)}
                onQuickLogSaved={(meal) => void quickLogSaved(meal)}
                styles={s}
                themeMode={themeMode}
              />
            ) : mode === "review" ? (
              <ReviewScreen
                meal={meal}
                analyzing={analyzing}
                analyzingLabel={analyzingLabel}
                error={parseError}
                savedNotice={savedNotice}
                submitting={submitting}
                editing={Boolean(editingLogId)}
                hideSaveAsMeal={composeMode}
                addLabel={addLogLabel}
                onName={(name) => {
                  setSavedNotice(null);
                  setMeal((cur) => (cur ? { ...cur, name } : cur));
                }}
                onAdjust={adjustMacro}
                onSetMacro={setMacro}
                onRemoveItem={removeReviewItem}
                onSubmit={() => void submitMeal()}
                onSave={() => void saveMealOnly()}
                onStartOver={close}
                styles={s}
                themeMode={themeMode}
              />
            ) : null}
            {BarcodeScanModal && barcodeScanVisible ? (
              <BarcodeScanModal
                embedded
                onClose={() => {
                  setBarcodeScanVisible(false);
                  if (mode !== "portion" && mode !== "review") {
                    close();
                  }
                }}
                onScanned={(value) => {
                  setBarcodeScanVisible(false);
                  void lookupBarcode(value);
                }}
                themeMode={themeMode}
                visible={barcodeScanVisible}
              />
            ) : null}
          </SafeAreaView>
        </KeyboardAvoidingView>
      </FitFoModal>
    </>
  );
}

// ── Scan ─────────────────────────────────────────────────────────────────────
function ScanScreen({
  photoUri,
  onPickPhoto,
  onAnalyze,
  hint,
  onChangeHint,
  error,
  styles,
  themeMode,
}: {
  photoUri: string | null;
  onPickPhoto: () => void;
  onAnalyze: () => void;
  hint: string;
  onChangeHint: (value: string) => void;
  error?: string | null;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <View style={styles.screenBody}>
      <View style={styles.scanArea}>
        <Pressable accessibilityRole="button" onPress={onPickPhoto} style={styles.scanDrop}>
          {photoUri ? (
            <Image resizeMode="cover" source={{ uri: photoUri }} style={styles.scanImage} />
          ) : (
            <View style={styles.scanPlaceholder}>
              <View style={styles.scanPlaceholderIcon}>
                <Ionicons color={c.primary} name="camera" size={26} />
              </View>
              <Text style={styles.scanPlaceholderText}>Tap to take or choose a meal photo</Text>
            </View>
          )}
        </Pressable>
        <TextInput
          multiline
          maxLength={500}
          onChangeText={onChangeHint}
          placeholder="Add a note to help the AI (e.g. grilled chicken, ~8oz, cooked in olive oil)"
          placeholderTextColor={c.textMuted}
          style={styles.scanNoteInput}
          textAlignVertical="top"
          value={hint}
        />
        <Text style={styles.scanHint}>
          We'll estimate calories and macros from the photo — your note helps us get it right.
        </Text>
        {error ? <Notice error={error} styles={styles} themeMode={themeMode} /> : null}
      </View>
      <View style={styles.screenFooter}>
        {photoUri ? (
          <Pressable accessibilityRole="button" onPress={onPickPhoto} style={styles.retakeBtn}>
            <Text style={styles.retakeText}>Retake</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={!photoUri}
          onPress={onAnalyze}
          style={[styles.primaryBtn, !photoUri ? styles.primaryBtnDisabled : null]}
        >
          <Text style={styles.primaryBtnText}>Analyze photo</Text>
        </Pressable>
      </View>
    </View>
  );
}

// ── Describe (voice recorder mounts only on this screen) ───────────────────
function DescribeScreenWithVoice({
  accessToken,
  value,
  onChange,
  onSubmit,
  runParse,
  analyzing,
  onError,
  inputHeight,
  error,
  styles,
  themeMode,
}: {
  accessToken: string;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  runParse: (text: string, returnMode: LogMode) => Promise<void>;
  analyzing: boolean;
  onError: (message: string | null) => void;
  inputHeight: number;
  error?: string | null;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const recorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 120);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  useEffect(() => {
    return () => {
      try {
        if (recorder.getStatus().isRecording) {
          void recorder.stop().catch(() => undefined);
        }
      } catch {
        // Native recorder may already be gone on unmount (Expo Go shared-object race).
      }
    };
  }, [recorder]);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing || analyzing) return;
    onError(null);
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await requestRecordingPermissionsAsync();
      }
      if (!permission.granted) {
        Alert.alert(
          "Microphone access needed",
          "FitFo needs microphone access to log meals by voice. Turn it on for FitFo in Settings.",
          [
            { text: "Not now", style: "cancel" },
            { text: "Open Settings", onPress: () => void Linking.openSettings() },
          ],
        );
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: "doNotMix",
      });

      if (recorderState.isRecording) {
        await recorder.stop();
      }

      await recorder.prepareToRecordAsync();
      recorder.record();
      setIsRecording(true);
    } catch {
      onError("Couldn't start recording. Please try again.");
      setIsRecording(false);
    }
  }, [analyzing, isRecording, isTranscribing, onError, recorder, recorderState.isRecording]);

  const stopRecordingAndParse = useCallback(async () => {
    if (isTranscribing) return;
    try {
      if (recorderState.isRecording) {
        await recorder.stop();
      }
    } catch {
      onError("Couldn't save that recording. Please try again.");
      setIsRecording(false);
      return;
    }
    const uri = recorder.uri;
    setIsRecording(false);
    if (!uri) {
      onError("That recording was empty. Please try again.");
      return;
    }
    setIsTranscribing(true);
    try {
      const { text } = await transcribeNutritionSpeech(accessToken, uri);
      const trimmed = text.trim();
      if (!trimmed) {
        onError("We didn't catch that. Try again or type it.");
        return;
      }
      onChange(trimmed);
      await runParse(trimmed, "describe");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Couldn't transcribe that clip.");
    } finally {
      setIsTranscribing(false);
    }
  }, [accessToken, isTranscribing, onChange, onError, recorder, recorderState.isRecording, runParse]);

  const handleVoicePress = useCallback(() => {
    if (isTranscribing) return;
    if (isRecording || recorderState.isRecording) {
      void stopRecordingAndParse();
      return;
    }
    void startRecording();
  }, [isRecording, isTranscribing, recorderState.isRecording, startRecording, stopRecordingAndParse]);

  return (
    <DescribeScreen
      error={error}
      inputHeight={inputHeight}
      isRecording={isRecording || recorderState.isRecording}
      isTranscribing={isTranscribing}
      onChange={onChange}
      onSubmit={onSubmit}
      onVoice={handleVoicePress}
      styles={styles}
      themeMode={themeMode}
      value={value}
    />
  );
}

// ── Describe ───────────────────────────────────────────────────────────────
function DescribeScreen({
  value,
  onChange,
  onSubmit,
  onVoice,
  isRecording,
  isTranscribing,
  inputHeight,
  error,
  styles,
  themeMode,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onVoice: () => void;
  isRecording: boolean;
  isTranscribing: boolean;
  inputHeight: number;
  error?: string | null;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  const empty = !value.trim();
  return (
    <View style={styles.screenBody}>
      <ScrollView
        contentContainerStyle={styles.describeContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.screenScroll}
      >
        <Text style={styles.describeHint}>
          Already ate it? Describe the meal and we&apos;ll estimate macros to log.
          For a recipe to cook, use Make me a meal instead.
        </Text>
        <View style={styles.describeCard}>
          <TextInput
            multiline
            onChangeText={onChange}
            placeholder="What did you eat?"
            placeholderTextColor={c.textMuted}
            style={[styles.describeInput, { height: inputHeight }]}
            textAlignVertical="top"
            value={value}
          />
          <Pressable
            accessibilityLabel={isRecording ? "Stop recording" : "Record voice"}
            accessibilityRole="button"
            onPress={onVoice}
            style={[styles.micBtn, isRecording ? styles.micBtnActive : null]}
          >
            {isTranscribing ? (
              <ActivityIndicator color={c.primary} size="small" />
            ) : (
              <Ionicons color={isRecording ? "#2E1714" : c.primaryLight} name="mic" size={16} />
            )}
          </Pressable>
        </View>

        {isRecording ? (
          <View style={styles.recordingRow}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingText}>Listening… tap the mic when you're done</Text>
          </View>
        ) : null}

        {error ? <Notice error={error} styles={styles} themeMode={themeMode} /> : null}

        {empty ? (
          <View style={styles.exampleBlock}>
            <Text style={styles.exampleEyebrow}>TRY</Text>
            {MEAL_EXAMPLES.map((example) => (
              <Pressable
                accessibilityRole="button"
                key={example}
                onPress={() => onChange(example)}
                style={styles.exampleRow}
              >
                <Text style={styles.exampleText}>{example}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.screenFooter}>
        <Pressable
          accessibilityRole="button"
          disabled={empty || isTranscribing}
          onPress={onSubmit}
          style={[styles.primaryBtn, empty ? styles.primaryBtnDisabled : null]}
        >
          <Text style={styles.primaryBtnText}>Log this meal</Text>
        </Pressable>
      </View>
    </View>
  );
}

// ── Search ───────────────────────────────────────────────────────────────
function SearchScreen({
  query,
  onQuery,
  results,
  searching,
  searchError,
  onRetry,
  onPick,
  busyId,
  styles,
  themeMode,
}: {
  query: string;
  onQuery: (v: string) => void;
  results: NutritionFoodItem[];
  searching: boolean;
  searchError: boolean;
  onRetry: () => void;
  onPick: (food: NutritionFoodItem) => void;
  busyId: string | null;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  return (
    <ScrollView
      contentContainerStyle={styles.searchContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={styles.screenScroll}
    >
      <View style={styles.searchBox}>
        <Ionicons color={c.textMuted} name="search" size={16} />
        <TextInput
          autoFocus
          onChangeText={onQuery}
          placeholder="Search branded or common foods"
          placeholderTextColor={c.textMuted}
          style={styles.searchInput}
          value={query}
        />
      </View>
      {searching ? (
        [0, 1, 2, 3, 4].map((i) => (
          <View key={`sk-${i}`} style={styles.foodSkeleton}>
            <View style={styles.foodSkeletonLineWide} />
            <View style={styles.foodSkeletonLineNarrow} />
          </View>
        ))
      ) : searchError ? (
        <Pressable onPress={onRetry} style={styles.searchStatus}>
          <Ionicons color={c.textMuted} name="cloud-offline-outline" size={22} />
          <Text style={styles.searchStatusTitle}>Couldn't load foods</Text>
          <Text style={styles.searchStatusHint}>Tap to try again</Text>
        </Pressable>
      ) : query.trim() && results.length === 0 ? (
        <View style={styles.searchStatus}>
          <Ionicons color={c.textMuted} name="search-outline" size={22} />
          <Text style={styles.searchStatusTitle}>No matches for “{query.trim()}”</Text>
          <Text style={styles.searchStatusHint}>Try a simpler name, or describe the whole meal.</Text>
        </View>
      ) : (
        <>
          {!query.trim() && results.length ? <Text style={styles.searchRecLabel}>Recommended</Text> : null}
          {results.map((food) => (
            <Pressable
              disabled={busyId === food.id}
              key={`food-${food.id}`}
              onPress={() => onPick(food)}
              style={styles.foodResult}
            >
              <View style={styles.foodResultText}>
                <Text numberOfLines={1} style={styles.foodName}>{food.name}</Text>
                <Text numberOfLines={1} style={styles.foodMeta}>
                  {[food.brand, food.serving_size_label].filter(Boolean).join(" · ") || "Common food"}
                </Text>
              </View>
              {busyId === food.id ? (
                <ActivityIndicator color={c.primary} size="small" />
              ) : (
                <Text style={styles.foodCals}>{roundMacro(food.kcal_per_serving)} cal</Text>
              )}
            </Pressable>
          ))}
        </>
      )}
    </ScrollView>
  );
}

// ── Portion ────────────────────────────────────────────────────────────────
function PortionScreen({
  food,
  onPick,
  styles,
  themeMode,
}: {
  food: NutritionFoodDetails;
  onPick: (portion: { label: string; gram_weight: number }) => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  return (
    <ScrollView contentContainerStyle={styles.searchContent} showsVerticalScrollIndicator={false} style={styles.screenScroll}>
      <Text style={styles.portionFoodName}>{food.name}</Text>
      {food.brand ? <Text style={styles.foodMeta}>{food.brand}</Text> : null}
      <View style={styles.portionWrap}>
        {(food.portions ?? []).map((portion) => (
          <Pressable
            key={`${portion.label}-${portion.gram_weight}`}
            onPress={() => onPick(portion)}
            style={styles.portionChip}
          >
            <Text style={styles.portionChipTitle}>{portion.label}</Text>
            <Text style={styles.portionChipMeta}>
              {roundMacro(buildMealFromFoodDetails(food, portion).totalMacros.calories)} cal
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

// ── Saved / recent ───────────────────────────────────────────────────────────
function SavedScreen({
  recentMeals,
  savedMeals,
  quickLoggingId,
  onEditRecent,
  onEditSaved,
  onQuickLogRecent,
  onQuickLogSaved,
  styles,
  themeMode,
}: {
  recentMeals: ParsedMeal[];
  savedMeals: NutritionSavedMeal[];
  quickLoggingId: string | null;
  onEditRecent: (meal: ParsedMeal) => void;
  onEditSaved: (meal: NutritionSavedMeal) => void;
  onQuickLogRecent: (meal: ParsedMeal) => void;
  onQuickLogSaved: (meal: NutritionSavedMeal) => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  const empty = !recentMeals.length && !savedMeals.length;
  return (
    <ScrollView contentContainerStyle={styles.searchContent} showsVerticalScrollIndicator={false} style={styles.screenScroll}>
      {empty ? (
        <View style={styles.searchStatus}>
          <Ionicons color={c.textMuted} name="bookmark-outline" size={22} />
          <Text style={styles.searchStatusTitle}>No saved meals yet</Text>
          <Text style={styles.searchStatusHint}>Meals you log or save show up here for one-tap reuse.</Text>
        </View>
      ) : (
        <Text style={styles.savedHint}>
          Tap + to log. Edit to change before logging.
        </Text>
      )}

      {savedMeals.length ? <Text style={styles.searchRecLabel}>Saved</Text> : null}
      {savedMeals.map((sm) => {
        const busy = quickLoggingId === sm.id;
        const name = sm.name || "Saved meal";
        return (
          <View key={`saved-${sm.id}`} style={styles.savedRow}>
            <View style={styles.foodResultText}>
              <Text numberOfLines={1} style={styles.foodName}>{name}</Text>
              <Text numberOfLines={1} style={styles.foodMeta}>
                {roundMacro(sm.total_calories)} cal · {roundMacro(sm.total_protein_g)}p · {roundMacro(sm.total_carbs_g)}c · {roundMacro(sm.total_fat_g)}f
              </Text>
            </View>
            <Pressable
              accessibilityLabel={`Edit ${name}`}
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => onEditSaved(sm)}
              style={styles.savedIconBtn}
            >
              <Ionicons color={c.textMuted} name="create-outline" size={18} />
            </Pressable>
            <Pressable
              accessibilityLabel={`Log ${name}`}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={6}
              onPress={() => onQuickLogSaved(sm)}
              style={[styles.savedAddBtn, busy ? styles.savedAddBtnDisabled : null]}
            >
              {busy ? (
                <ActivityIndicator color={c.primary} size="small" />
              ) : (
                <Ionicons color={c.primary} name="add" size={22} />
              )}
            </Pressable>
          </View>
        );
      })}

      {recentMeals.length ? <Text style={styles.searchRecLabel}>Recent</Text> : null}
      {recentMeals.map((rm) => {
        const busy = quickLoggingId === rm.id;
        const name = rm.name || "Meal";
        return (
          <View key={`recent-${rm.id}`} style={styles.savedRow}>
            <View style={styles.foodResultText}>
              <Text numberOfLines={1} style={styles.foodName}>{name}</Text>
              <Text numberOfLines={1} style={styles.foodMeta}>
                {roundMacro(rm.totalMacros.calories)} cal · {roundMacro(rm.totalMacros.protein)}p · {roundMacro(rm.totalMacros.carbs)}c · {roundMacro(rm.totalMacros.fat)}f
              </Text>
            </View>
            <Pressable
              accessibilityLabel={`Edit ${name}`}
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => onEditRecent(rm)}
              style={styles.savedIconBtn}
            >
              <Ionicons color={c.textMuted} name="create-outline" size={18} />
            </Pressable>
            <Pressable
              accessibilityLabel={`Log ${name}`}
              accessibilityRole="button"
              disabled={busy}
              hitSlop={6}
              onPress={() => onQuickLogRecent(rm)}
              style={[styles.savedAddBtn, busy ? styles.savedAddBtnDisabled : null]}
            >
              {busy ? (
                <ActivityIndicator color={c.primary} size="small" />
              ) : (
                <Ionicons color={c.primary} name="add" size={22} />
              )}
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

// ── Review ─────────────────────────────────────────────────────────────────
const CALORIE_REPEAT_INITIAL_MS = 320;
const CALORIE_REPEAT_FAST_MS = 55;
const CALORIE_REPEAT_MEDIUM_MS = 90;
const CALORIE_REPEAT_SLOW_MS = 140;

function useStepRepeat(onStep: () => void) {
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickCountRef = useRef(0);
  const onStepRef = useRef(onStep);

  useEffect(() => {
    onStepRef.current = onStep;
  }, [onStep]);

  const clearRepeat = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    tickCountRef.current = 0;
  }, []);

  const scheduleNextTick = useCallback(() => {
    const ticks = tickCountRef.current;
    const delay =
      ticks > 24 ? CALORIE_REPEAT_FAST_MS : ticks > 10 ? CALORIE_REPEAT_MEDIUM_MS : CALORIE_REPEAT_SLOW_MS;
    intervalRef.current = setTimeout(() => {
      onStepRef.current();
      tickCountRef.current += 1;
      scheduleNextTick();
    }, delay);
  }, []);

  const onPressIn = useCallback(() => {
    clearRepeat();
    lightTap();
    onStepRef.current();
    tickCountRef.current = 1;
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null;
      scheduleNextTick();
    }, CALORIE_REPEAT_INITIAL_MS);
  }, [clearRepeat, scheduleNextTick]);

  const onPressOut = useCallback(() => {
    clearRepeat();
  }, [clearRepeat]);

  useEffect(() => () => clearRepeat(), [clearRepeat]);

  return { onPressIn, onPressOut };
}

function CalorieAdjuster({
  value,
  onAdjust,
  onSet,
  styles,
  themeMode,
}: {
  value: number;
  onAdjust: (delta: number) => void;
  onSet: (value: number) => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<TextInput>(null);

  const stepDown = useCallback(() => onAdjust(-10), [onAdjust]);
  const stepUp = useCallback(() => onAdjust(10), [onAdjust]);
  const repeatDown = useStepRepeat(stepDown);
  const repeatUp = useStepRepeat(stepUp);

  const startEditing = useCallback(() => {
    setDraft(String(roundMacro(value)));
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [value]);

  const commitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed) {
      const parsed = Number(trimmed.replace(/[^\d.]/g, ""));
      if (Number.isFinite(parsed)) {
        onSet(parsed);
      }
    }
    setEditing(false);
  }, [draft, onSet]);

  return (
    <View style={styles.calRow}>
      <Pressable
        accessibilityLabel="Decrease calories"
        accessibilityRole="button"
        onPressIn={repeatDown.onPressIn}
        onPressOut={repeatDown.onPressOut}
        style={styles.calStepBtn}
      >
        <Ionicons color={c.textSecondary} name="remove" size={16} />
      </Pressable>
      <View style={styles.calCenter}>
        <Pressable
          accessibilityLabel="Type calories"
          accessibilityRole="button"
          hitSlop={8}
          onPress={startEditing}
          style={styles.calEditBtn}
        >
          <Ionicons color={c.textMuted} name="pencil" size={14} />
        </Pressable>
        {editing ? (
          <TextInput
            ref={inputRef}
            keyboardType="number-pad"
            onBlur={commitDraft}
            onChangeText={setDraft}
            onSubmitEditing={commitDraft}
            returnKeyType="done"
            selectTextOnFocus
            style={styles.calValueInput}
            value={draft}
          />
        ) : (
          <Pressable accessibilityLabel="Edit calories" accessibilityRole="button" onPress={startEditing}>
            <Text style={styles.calValue}>{roundMacro(value)}</Text>
          </Pressable>
        )}
        <Text style={styles.calLabel}>calories</Text>
      </View>
      <Pressable
        accessibilityLabel="Increase calories"
        accessibilityRole="button"
        onPressIn={repeatUp.onPressIn}
        onPressOut={repeatUp.onPressOut}
        style={styles.calStepBtn}
      >
        <Ionicons color={c.textSecondary} name="add" size={16} />
      </Pressable>
    </View>
  );
}

function ReviewScreen({
  meal,
  analyzing,
  analyzingLabel,
  error,
  savedNotice,
  submitting,
  editing,
  hideSaveAsMeal = false,
  addLabel,
  onName,
  onAdjust,
  onSetMacro,
  onRemoveItem,
  onSubmit,
  onSave,
  onStartOver,
  styles,
  themeMode,
}: {
  meal: ParsedMeal | null;
  analyzing: boolean;
  analyzingLabel: string;
  error?: string | null;
  savedNotice?: string | null;
  submitting: boolean;
  editing: boolean;
  hideSaveAsMeal?: boolean;
  addLabel: string;
  onName: (name: string) => void;
  onAdjust: (key: keyof MacroEstimate, delta: number) => void;
  onSetMacro: (key: keyof MacroEstimate, value: number) => void;
  onRemoveItem: (id: string) => void;
  onSubmit: () => void;
  onSave: () => void;
  onStartOver: () => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;

  if (analyzing) {
    return (
      <View style={styles.reviewLoading}>
        <ActivityIndicator color={c.primary} size="small" />
        <Text style={styles.reviewLoadingText}>{analyzingLabel}</Text>
      </View>
    );
  }

  if (!meal) {
    return (
      <View style={styles.reviewLoading}>
        <Ionicons color={c.textMuted} name="alert-circle-outline" size={26} />
        <Text style={styles.reviewLoadingText}>{error || "Nothing to review yet."}</Text>
        <Pressable accessibilityRole="button" onPress={onStartOver} style={styles.retakeBtn}>
          <Text style={styles.retakeText}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  const total = meal.totalMacros;
  const showItems = meal.items.length > 1;

  return (
    <View style={styles.screenBody}>
      <ScrollView contentContainerStyle={styles.reviewContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={styles.screenScroll}>
        <TextInput
          onChangeText={onName}
          placeholder="Meal name"
          placeholderTextColor={c.textMuted}
          style={styles.reviewName}
          value={meal.name || ""}
        />

        <CalorieAdjuster
          onAdjust={(delta) => onAdjust("calories", delta)}
          onSet={(next) => onSetMacro("calories", next)}
          styles={styles}
          themeMode={themeMode}
          value={total.calories}
        />

        <View style={styles.macroCardRow}>
          <MacroCard color={MACRO_COLORS.protein} label="PROTEIN" onMinus={() => onAdjust("protein", -1)} onPlus={() => onAdjust("protein", 1)} onSet={(v) => onSetMacro("protein", v)} styles={styles} value={roundMacro(total.protein)} />
          <MacroCard color={MACRO_COLORS.carbs} label="CARBS" onMinus={() => onAdjust("carbs", -1)} onPlus={() => onAdjust("carbs", 1)} onSet={(v) => onSetMacro("carbs", v)} styles={styles} value={roundMacro(total.carbs)} />
          <MacroCard color={MACRO_COLORS.fat} label="FAT" onMinus={() => onAdjust("fat", -1)} onPlus={() => onAdjust("fat", 1)} onSet={(v) => onSetMacro("fat", v)} styles={styles} value={roundMacro(total.fat)} />
        </View>

        {showItems ? (
          <View style={styles.itemsBlock}>
            <Text style={styles.itemsEyebrow}>DETECTED ITEMS</Text>
            {meal.items.map((item) => (
              <View key={item.id} style={styles.itemRow}>
                <Text numberOfLines={1} style={styles.itemName}>{item.name}</Text>
                <Text style={styles.itemCals}>{roundMacro(item.macros.calories)} cal</Text>
                <Pressable accessibilityLabel={`Remove ${item.name}`} accessibilityRole="button" hitSlop={8} onPress={() => onRemoveItem(item.id)} style={styles.itemRemove}>
                  <Ionicons color={c.textMuted} name="close" size={14} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {error ? <Notice error={error} styles={styles} themeMode={themeMode} /> : null}
        {savedNotice ? <Notice styles={styles} text={savedNotice} themeMode={themeMode} /> : null}
      </ScrollView>

      <View style={styles.screenFooter}>
        <Pressable accessibilityRole="button" disabled={submitting} onPress={onSubmit} style={[styles.primaryBtn, submitting ? styles.primaryBtnDisabled : null]}>
          {submitting ? <ActivityIndicator color="#080808" size="small" /> : <Text style={styles.primaryBtnText}>{editing ? "Save changes" : addLabel}</Text>}
        </Pressable>
        <View style={styles.reviewFooterActions}>
          {!editing && !hideSaveAsMeal ? (
            <Pressable
              accessibilityRole="button"
              disabled={Boolean(savedNotice)}
              onPress={onSave}
              style={styles.footerLinkRow}
            >
              <Ionicons
                color={savedNotice ? c.primary : c.textMuted}
                name={savedNotice ? "bookmark" : "bookmark-outline"}
                size={14}
              />
              <Text style={[styles.footerLink, savedNotice ? { color: c.primary } : null]}>
                {savedNotice ? "Saved" : "Save as meal"}
              </Text>
            </Pressable>
          ) : (
            <View />
          )}
          <Pressable accessibilityRole="button" onPress={onStartOver}>
            <Text style={styles.footerLink}>{hideSaveAsMeal ? "Cancel" : "Start over"}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function MacroCard({
  color,
  label,
  value,
  onMinus,
  onPlus,
  onSet,
  styles,
}: {
  color: string;
  label: string;
  value: number;
  onMinus: () => void;
  onPlus: () => void;
  onSet: (value: number) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<TextInput>(null);

  const startEditing = useCallback(() => {
    setDraft(String(value));
    setEditing(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [value]);

  const commitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if (trimmed) {
      const parsed = Number(trimmed.replace(/[^\d.]/g, ""));
      if (Number.isFinite(parsed)) onSet(parsed);
    }
    setEditing(false);
  }, [draft, onSet]);

  return (
    <View style={styles.macroCard}>
      <Text style={[styles.macroCardLabel, { color }]}>{label}</Text>
      {editing ? (
        <View style={styles.macroCardValueRow}>
          <TextInput
            ref={inputRef}
            keyboardType="number-pad"
            onBlur={commitDraft}
            onChangeText={setDraft}
            onSubmitEditing={commitDraft}
            returnKeyType="done"
            selectTextOnFocus
            style={styles.macroCardValueInput}
            value={draft}
          />
          <Text style={styles.macroCardUnit}>g</Text>
        </View>
      ) : (
        <Pressable
          accessibilityLabel={`Type ${label}`}
          accessibilityRole="button"
          hitSlop={6}
          onPress={startEditing}
        >
          <Text style={styles.macroCardValue}>{value}g</Text>
        </Pressable>
      )}
      <View style={styles.macroCardSteppers}>
        <Pressable accessibilityLabel={`Decrease ${label}`} accessibilityRole="button" hitSlop={6} onPress={onMinus} style={styles.macroStep}>
          <Text style={styles.macroStepText}>–</Text>
        </Pressable>
        <Pressable accessibilityLabel={`Increase ${label}`} accessibilityRole="button" hitSlop={6} onPress={onPlus} style={styles.macroStep}>
          <Text style={styles.macroStepText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Notice({
  error,
  styles,
  themeMode,
  text,
}: {
  error?: string | null;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
  text?: string | null;
}) {
  const value = error || text;
  if (!value) return null;
  const theme = getTheme(themeMode);
  return (
    <View style={[styles.notice, error ? styles.noticeError : null]}>
      <Ionicons
        color={error ? theme.colors.error : theme.colors.success}
        name={error ? "alert-circle-outline" : "checkmark-circle-outline"}
        size={16}
      />
      <Text style={[styles.noticeText, error ? styles.noticeTextError : null]}>{value}</Text>
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  const primaryTint = isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)";
  return StyleSheet.create({
    modalRoot: { flex: 1, backgroundColor: c.background, overflow: "hidden" },
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 12,
    },
    topBarBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    topBarTitle: { flex: 1, textAlign: "center", fontFamily: F.black, fontSize: 18, color: c.textPrimary, letterSpacing: -0.4 },

    // Generic screen scaffold
    screenBody: { flex: 1, minHeight: 0 },
    screenScroll: { flex: 1, minHeight: 0 },
    screenFooter: {
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: Platform.OS === "ios" ? 12 : 18,
      gap: 12,
    },
    primaryBtn: {
      minHeight: 54,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 20,
      backgroundColor: c.primary,
    },
    primaryBtnDisabled: { backgroundColor: isDark ? "#3A362F" : "#C7CEDD" },
    primaryBtnText: { fontFamily: F.bold, fontSize: 16, color: isDark ? "#080808" : c.surface },
    retakeBtn: { alignSelf: "center", paddingVertical: 8, paddingHorizontal: 18 },
    retakeText: { fontFamily: F.semiBold, fontSize: 13, color: c.textMuted },

    // Scan
    scanArea: { flex: 1, paddingHorizontal: 20, paddingTop: 4, minHeight: 0 },
    scanDrop: {
      flex: 1,
      borderRadius: 26,
      overflow: "hidden",
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    scanImage: { width: "100%", height: "100%" },
    scanPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 30 },
    scanPlaceholderIcon: {
      width: 60,
      height: 60,
      borderRadius: 30,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: primaryTint,
    },
    scanPlaceholderText: { fontFamily: F.medium, fontSize: 13.5, color: c.textMuted, textAlign: "center" },
    scanNoteInput: {
      marginTop: 14,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 46,
      maxHeight: 96,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textPrimary,
    },
    scanHint: { fontFamily: F.medium, fontSize: 12.5, color: c.textMuted, textAlign: "center", paddingVertical: 14 },

    // Describe
    describeContent: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 16, gap: 12 },
    describeHint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
    },
    describeCard: {
      borderRadius: 22,
      padding: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      position: "relative",
    },
    describeInput: {
      fontFamily: F.medium,
      fontSize: 15,
      color: c.textPrimary,
      paddingRight: 40,
      padding: 0,
    },
    micBtn: {
      position: "absolute",
      top: 12,
      right: 12,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceStrong,
    },
    micBtnActive: { backgroundColor: c.error },
    recordingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 12, paddingHorizontal: 4 },
    recordingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: c.error },
    recordingText: { fontFamily: F.medium, fontSize: 12.5, color: c.textMuted },
    exampleBlock: { gap: 8, paddingTop: 18 },
    exampleEyebrow: { fontFamily: F.medium, fontSize: 11.5, letterSpacing: 0.4, color: c.textMuted },
    exampleRow: {
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    exampleText: { fontFamily: F.medium, fontSize: 13, color: c.textSecondary },

    // Search
    searchContent: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 10 },
    searchBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      minHeight: 48,
      paddingHorizontal: 12,
      backgroundColor: c.surfaceMuted,
    },
    searchInput: { flex: 1, fontFamily: F.medium, fontSize: 15, color: c.textPrimary, paddingVertical: 8 },
    searchRecLabel: {
      fontFamily: F.medium,
      fontSize: 11.5,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 6,
    },
    foodSkeleton: {
      borderRadius: 16,
      padding: 14,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    foodSkeletonLineWide: { height: 12, width: "62%", borderRadius: 6, backgroundColor: c.surfaceMuted },
    foodSkeletonLineNarrow: { height: 10, width: "38%", borderRadius: 5, backgroundColor: c.surfaceMuted },
    searchStatus: { alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 46, paddingHorizontal: 24 },
    searchStatusTitle: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary, textAlign: "center" },
    searchStatusHint: { fontFamily: F.regular, fontSize: 13, lineHeight: 18, color: c.textMuted, textAlign: "center" },
    foodResult: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 16,
      padding: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    foodResultText: { flex: 1, minWidth: 0 },
    foodName: { fontFamily: F.bold, fontSize: 14.5, color: c.textPrimary },
    foodMeta: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    foodCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    savedHint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      marginBottom: 2,
    },
    savedRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 18,
      padding: 15,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    savedIconBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    savedAddBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.10)",
    },
    savedAddBtnDisabled: { opacity: 0.5 },

    // Portion
    portionFoodName: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    portionWrap: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 4 },
    portionChip: {
      minWidth: "46%",
      flexGrow: 1,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 13,
      gap: 3,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    portionChipTitle: { fontFamily: F.semiBold, fontSize: 13.5, color: c.textPrimary },
    portionChipMeta: { fontFamily: F.medium, fontSize: 11.5, color: c.textMuted },

    // Review
    reviewLoading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 30 },
    reviewLoadingText: { fontFamily: F.medium, fontSize: 13.5, color: c.textMuted, textAlign: "center" },
    reviewContent: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 16 },
    reviewName: {
      fontFamily: F.bold,
      fontSize: 19,
      color: c.textPrimary,
      paddingVertical: 6,
      paddingBottom: 14,
    },
    calRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18, paddingBottom: 22 },
    calStepBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    calCenter: { alignItems: "center", minWidth: 128 },
    calEditBtn: {
      marginBottom: 6,
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    calValue: { fontFamily: F.display, fontSize: 46, color: c.primaryBright, letterSpacing: -1 },
    calValueInput: {
      fontFamily: F.display,
      fontSize: 46,
      color: c.primaryBright,
      letterSpacing: -1,
      minWidth: 120,
      textAlign: "center",
      paddingVertical: 0,
      paddingHorizontal: 4,
    },
    calLabel: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    macroCardRow: { flexDirection: "row", gap: 10, paddingBottom: 22 },
    macroCard: {
      flex: 1,
      alignItems: "center",
      gap: 8,
      borderRadius: 18,
      paddingVertical: 14,
      paddingHorizontal: 4,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    macroCardLabel: { fontFamily: F.bold, fontSize: 11, letterSpacing: 0.3 },
    macroCardValue: { fontFamily: F.bold, fontSize: 17, color: c.textPrimary },
    macroCardValueRow: { flexDirection: "row", alignItems: "center", justifyContent: "center" },
    macroCardValueInput: {
      fontFamily: F.bold,
      fontSize: 17,
      color: c.primaryBright,
      textAlign: "center",
      minWidth: 34,
      paddingVertical: 0,
      paddingHorizontal: 0,
    },
    macroCardUnit: { fontFamily: F.bold, fontSize: 17, color: c.textPrimary },
    macroCardSteppers: { flexDirection: "row", gap: 8 },
    macroStep: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    macroStepText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary, lineHeight: 16 },
    itemsBlock: { gap: 2 },
    itemsEyebrow: { fontFamily: F.bold, fontSize: 12, letterSpacing: 0.3, color: c.textMuted, paddingBottom: 6 },
    itemRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    itemName: { flex: 1, fontFamily: F.medium, fontSize: 13.5, color: c.textSecondary },
    itemCals: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    itemRemove: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
    reviewFooterActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    footerLinkRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    footerLink: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },

    // Notice
    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 11,
      marginTop: 14,
      backgroundColor: primaryTint,
    },
    noticeError: { backgroundColor: c.errorSoft },
    noticeText: { flex: 1, fontFamily: F.medium, fontSize: 12.5, color: c.textSecondary },
    noticeTextError: { color: c.error },
  });
};
