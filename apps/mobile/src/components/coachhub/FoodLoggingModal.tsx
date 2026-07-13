import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Linking,
  Modal,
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
  formatAmount,
  formatMacroSummary,
  loadRecentParsedMeals,
  patchItemAmount,
  patchItemMacros,
  removeMealItem,
  roundMacro,
  saveRecentParsedMeal,
  savedMealPayloadFromParsed,
  toNutritionLogInputs,
  updateMealItem,
  withMealTotals,
  type MacroEstimate,
  type ParsedFoodItem,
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

type LogMode = "input" | "review" | "search" | "quick" | "portion";

const SPEECH_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 64000,
};

const MEAL_EXAMPLES = [
  "150g chicken, rice, broccoli",
  "2 eggs, avocado toast, coffee",
  "Greek yogurt, banana, peanut butter",
];

type FoodBarcodeScanModalComponent = ComponentType<{
  visible: boolean;
  onClose: () => void;
  onScanned: (value: string) => void;
  themeMode?: ThemeMode;
}>;

interface FoodLoggingModalProps {
  accessToken: string;
  clientId?: string | null;
  commonFoods?: NutritionFoodItem[];
  quickFoods?: NutritionFoodItem[];
  /** Prefill review when opening from hub recent / plan slot edit. */
  initialMeal?: ParsedMeal | null;
  /** When set, submit PATCHes this log instead of creating new rows. */
  editingLogId?: string | null;
  /** ISO date to attach to the log (defaults to today on the server). */
  logDate?: string | null;
  themeMode?: ThemeMode;
  visible: boolean;
  onClose: () => void;
  onLogged: (log?: NutritionLogEntry | NutritionLogEntry[]) => Promise<void> | void;
}

function lightTap() {
  hapticLightTap();
}

function numeric(value: string | number | undefined): number {
  if (value == null) return 0;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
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
  editingLogId = null,
  logDate = null,
  themeMode = "dark",
  visible,
  onClose,
  onLogged,
}: FoodLoggingModalProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const s = useMemo(() => createStyles(themeMode), [themeMode]);
  const { height: windowHeight } = useWindowDimensions();
  const composeInputHeight = Math.max(84, Math.min(120, windowHeight * 0.13));

  const [mode, setMode] = useState<LogMode>("input");
  const [mealText, setMealText] = useState("");
  const [meal, setMeal] = useState<ParsedMeal | null>(null);
  const [recentMeals, setRecentMeals] = useState<ParsedMeal[]>([]);
  const [savedMeals, setSavedMeals] = useState<NutritionSavedMeal[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NutritionFoodItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [portionFood, setPortionFood] = useState<NutritionFoodDetails | null>(null);
  const [portionBusyId, setPortionBusyId] = useState<string | null>(null);
  const [quickName, setQuickName] = useState("");
  const [quickCalories, setQuickCalories] = useState("");
  const [quickProtein, setQuickProtein] = useState("");
  const [quickCarbs, setQuickCarbs] = useState("");
  const [quickFat, setQuickFat] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [barcodeScanVisible, setBarcodeScanVisible] = useState(false);
  const [BarcodeScanModal, setBarcodeScanModal] =
    useState<FoodBarcodeScanModalComponent | null>(null);
  const [barcodeBusy, setBarcodeBusy] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqId = useRef(0);
  const appliedInitialKey = useRef<string | null>(null);
  const recorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 120);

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
    setMode("review");
    setParseError(null);
  }, [initialMeal, visible]);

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
    setMode("input");
    setMealText("");
    setMeal(null);
    setParseError(null);
    setVoiceNotice(null);
    setSavedNotice(null);
    setSearchQuery("");
    setSearchResults([]);
    setSearching(false);
    setSearchError(false);
    setPortionFood(null);
    setPortionBusyId(null);
    setQuickName("");
    setQuickCalories("");
    setQuickProtein("");
    setQuickCarbs("");
    setQuickFat("");
    setBarcodeScanVisible(false);
    setBarcodeBusy(false);
  };

  const close = () => {
    if (recorderState.isRecording) {
      void recorder.stop().catch(() => undefined);
    }
    setIsRecording(false);
    resetModal();
    onClose();
  };

  const parseWithAi = async (textOverride?: string) => {
    const text = (textOverride ?? mealText).trim();
    if (!text) {
      setParseError("Type a meal first.");
      return;
    }
    setParsing(true);
    setParseError(null);
    setSavedNotice(null);
    try {
      const res = await askNutritionAi(accessToken, text, "parse_meal");
      if (res.mode !== "parse_meal") return;
      const parsedMeal = buildParsedMealFromAiResult(res.result, text);
      if (!parsedMeal.items.length) {
        setParseError("Could not split that into foods yet. Try quick add or search manually.");
        return;
      }
      setMeal(parsedMeal);
      setMode("review");
    } catch {
      setParseError("Could not parse that meal. You can still quick add or search manually.");
    } finally {
      setParsing(false);
    }
  };

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing || parsing) return;
    setParseError(null);
    setVoiceNotice(null);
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
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setIsRecording(true);
      setVoiceNotice("Listening… tap Voice again when you're done.");
    } catch {
      setParseError("Couldn't start recording. Please try again.");
      setIsRecording(false);
    }
  }, [isRecording, isTranscribing, parsing, recorder]);

  const stopRecordingAndParse = useCallback(async () => {
    if (isTranscribing) return;
    setVoiceNotice(null);
    try {
      if (recorderState.isRecording) {
        await recorder.stop();
      }
    } catch {
      setParseError("Couldn't save that recording. Please try again.");
      setIsRecording(false);
      return;
    }
    const uri = recorder.uri;
    setIsRecording(false);
    if (!uri) {
      setParseError("That recording was empty. Please try again.");
      return;
    }
    setIsTranscribing(true);
    try {
      const { text } = await transcribeNutritionSpeech(accessToken, uri);
      const trimmed = text.trim();
      if (!trimmed) {
        setParseError("We didn't catch that. Try again or type it.");
        return;
      }
      setMealText(trimmed);
      await parseWithAi(trimmed);
    } catch (error) {
      setParseError(
        error instanceof Error ? error.message : "Couldn't transcribe that clip.",
      );
    } finally {
      setIsTranscribing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, isTranscribing, recorder, recorderState.isRecording]);

  const handleVoicePress = useCallback(() => {
    if (isTranscribing) return;
    if (isRecording || recorderState.isRecording) {
      void stopRecordingAndParse();
      return;
    }
    void startRecording();
  }, [isRecording, isTranscribing, recorderState.isRecording, startRecording, stopRecordingAndParse]);

  const analyzePhoto = async (source: "camera" | "library") => {
    setParseError(null);
    setVoiceNotice(null);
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

    setPhotoBusy(true);
    try {
      const note = mealText.trim();
      const res = await parseNutritionPhoto(accessToken, asset.uri, {
        mimeType: asset.mimeType ?? "image/jpeg",
        fileName: asset.fileName ?? undefined,
        note: note || undefined,
      });
      const parsedMeal = buildParsedMealFromAiResult(res.result, note || "Meal photo");
      if (!parsedMeal.items.length) {
        setParseError("Couldn't spot any food in that photo. Try a clearer shot or describe it instead.");
        return;
      }
      setMeal(parsedMeal);
      setMode("review");
    } catch (error) {
      setParseError(
        error instanceof Error ? error.message : "Could not analyze that photo right now.",
      );
    } finally {
      setPhotoBusy(false);
    }
  };

  const handlePhotoPress = () => {
    if (photoBusy) return;
    Alert.alert("Log from a photo", "Snap your meal or pick an existing photo.", [
      { text: "Take photo", onPress: () => void analyzePhoto("camera") },
      { text: "Choose from library", onPress: () => void analyzePhoto("library") },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const addFoodToReview = (food: NutritionFoodItem) => {
    const nextMeal = buildMealFromFood(food);
    const nextItem = nextMeal.items[0];
    setMeal((current) => {
      if (!current) return nextMeal;
      return withMealTotals({
        ...current,
        name: current.name || nextMeal.name,
        items: [...current.items, nextItem],
      });
    });
    setMode("review");
    setSearchQuery("");
    setSearchResults([]);
    setPortionFood(null);
    setParseError(null);
  };

  const addDetailsToReview = (details: NutritionFoodDetails, portion: { label: string; gram_weight: number }) => {
    const nextMeal = buildMealFromFoodDetails(details, portion);
    const nextItem = nextMeal.items[0];
    setMeal((current) => {
      if (!current) return nextMeal;
      return withMealTotals({
        ...current,
        name: current.name || nextMeal.name,
        items: [...current.items, nextItem],
      });
    });
    setMode("review");
    setSearchQuery("");
    setSearchResults([]);
    setPortionFood(null);
    setParseError(null);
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
        addFoodToReview(details);
      }
    } catch {
      addFoodToReview(food);
    } finally {
      setPortionBusyId(null);
    }
  };

  const lookupBarcode = async (raw: string) => {
    setBarcodeScanVisible(false);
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
      await pickSearchFood(match);
    } catch {
      setParseError("Couldn't look up that barcode right now.");
    } finally {
      setBarcodeBusy(false);
    }
  };

  const openBarcodeScanner = () => {
    if (barcodeBusy) return;
    setParseError(null);
    setBarcodeScanVisible(true);
  };

  const submitMeal = async (mealToSubmit: ParsedMeal | null = meal) => {
    if (!mealToSubmit || !mealToSubmit.items.length || !canLog(mealToSubmit.totalMacros)) {
      setParseError("Add at least one macro before logging.");
      return;
    }
    const finalMeal = withMealTotals(mealToSubmit);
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
        const nextRecent = await saveRecentParsedMeal(finalMeal, clientId);
        setRecentMeals(nextRecent);
        lightTap();
        await onLogged(extras.length ? [log, ...extras] : log);
        close();
        return;
      }
      const { logs: logged } = await logClientNutritionBatch(accessToken, payloads);
      const nextRecent = await saveRecentParsedMeal(finalMeal, clientId);
      setRecentMeals(nextRecent);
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
    if (!meal || !meal.items.length) return;
    try {
      await createSavedNutritionMeal(accessToken, savedMealPayloadFromParsed(meal));
      const nextRecent = await saveRecentParsedMeal(meal, clientId);
      setRecentMeals(nextRecent);
      await refreshSavedMeals();
      setSavedNotice("Saved as meal.");
    } catch {
      const nextRecent = await saveRecentParsedMeal(meal, clientId);
      setRecentMeals(nextRecent);
      setSavedNotice("Saved on this device.");
    }
  };

  const submitQuickAdd = async () => {
    const quickMeal = buildQuickAddMeal({
      name: quickName,
      calories: quickCalories,
      protein: quickProtein,
      carbs: quickCarbs,
      fat: quickFat,
    });
    await submitMeal(quickMeal);
  };

  const reviewQuickAdd = () => {
    const quickMeal = buildQuickAddMeal({
      name: quickName,
      calories: quickCalories,
      protein: quickProtein,
      carbs: quickCarbs,
      fat: quickFat,
    });
    setMeal(quickMeal);
    setMode("review");
  };

  const reuseMeal = (stored: ParsedMeal) => {
    setMeal(cloneMealForReuse(stored));
    setMealText(stored.rawInput || stored.name || "");
    setMode("review");
    setParseError(null);
  };

  const reuseSavedMeal = (saved: NutritionSavedMeal) => {
    setMeal(buildMealFromSavedMeal(saved));
    setMealText(saved.name || "");
    setMode("review");
    setParseError(null);
    void touchSavedNutritionMeal(accessToken, saved.id).catch(() => undefined);
  };

  const todayLocal = (() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  })();
  const addLogLabel = !logDate || logDate === todayLocal ? "Add to today" : "Add to this day";
  const displayedSearchResults = searchQuery.trim()
    ? searchResults
    : [...quickFoods, ...commonFoods].slice(0, 8);

  return (
    <>
    <Modal animationType="slide" onRequestClose={close} presentationStyle="pageSheet" visible={visible}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalRoot}>
        <SafeAreaView style={s.modalRoot}>
          <View style={s.header}>
            <View style={s.headerText}>
              <Text style={s.title}>Log food</Text>
              <Text style={s.subtitle}>Describe your meal. FitFo handles the rest.</Text>
            </View>
            <Pressable accessibilityRole="button" hitSlop={10} onPress={close} style={s.iconBtn}>
              <Ionicons color={c.textPrimary} name="close" size={20} />
            </Pressable>
          </View>

          {mode === "input" ? (
            <View key="log-input" style={s.inputScreen}>
              <ScrollView
                contentContainerStyle={s.inputBodyContent}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                style={s.inputBody}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setSearchQuery("");
                    setSearchResults([]);
                    setParseError(null);
                    setMode("search");
                  }}
                  style={s.searchLauncher}
                >
                  <Ionicons color={c.textMuted} name="search" size={16} />
                  <Text style={s.searchLauncherText}>Search foods</Text>
                  <Ionicons color={c.textMuted} name="chevron-forward" size={16} />
                </Pressable>

                <View style={s.composeCard}>
                  <View style={s.composeHead}>
                    <Text style={s.composeEyebrow}>Whole meal</Text>
                    <Text style={s.composeHint}>One sentence is enough</Text>
                  </View>

                  <TextInput
                    multiline
                    onChangeText={(value) => {
                      setMealText(value);
                      setParseError(null);
                      setVoiceNotice(null);
                    }}
                    placeholder="What did you eat?"
                    placeholderTextColor={c.textMuted}
                    style={[s.nlInput, { height: composeInputHeight }]}
                    textAlignVertical="top"
                    value={mealText}
                  />

                  {!mealText.trim() ? (
                    <View style={s.exampleRow}>
                      {MEAL_EXAMPLES.map((example) => (
                        <Pressable
                          key={example}
                          onPress={() => {
                            setMealText(example);
                            setParseError(null);
                          }}
                          style={s.exampleChip}
                        >
                          <Text numberOfLines={1} style={s.exampleChipText}>{example}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>

                <Notice error={parseError} styles={s} text={voiceNotice} themeMode={themeMode} />

                {parsing || photoBusy || isTranscribing || barcodeBusy ? (
                  <View style={s.loadingCard}>
                    <ActivityIndicator color={c.primary} size="small" />
                    <Text style={s.loadingText}>
                      {barcodeBusy
                        ? "Looking up barcode…"
                        : isTranscribing
                        ? "Transcribing your meal…"
                        : photoBusy
                          ? "Reading your photo…"
                          : "Breaking down foods…"}
                    </Text>
                  </View>
                ) : null}

                <RecentMeals meals={recentMeals} onPick={reuseMeal} styles={s} themeMode={themeMode} />
                <SavedMeals meals={savedMeals} onPick={reuseSavedMeal} styles={s} themeMode={themeMode} />
              </ScrollView>

              <MethodFab
                actions={[
                  {
                    icon: isRecording ? "stop-circle" : "mic",
                    label: isRecording ? "Stop" : "Voice",
                    onPress: handleVoicePress,
                    active: isRecording,
                    busy: isTranscribing,
                  },
                  { icon: "camera", label: "Photo", onPress: handlePhotoPress, busy: photoBusy },
                  { icon: "barcode", label: "Barcode", onPress: openBarcodeScanner, busy: barcodeBusy },
                ]}
                styles={s}
                themeMode={themeMode}
              />

              <View style={s.footer}>
                <Pressable
                  disabled={parsing || !mealText.trim()}
                  onPress={() => void parseWithAi()}
                  style={[
                    s.footerPrimaryBtn,
                    (!mealText.trim() || parsing) ? s.footerPrimaryBtnDisabled : null,
                  ]}
                >
                  {parsing ? (
                    <ActivityIndicator color={c.surface} size="small" />
                  ) : (
                    <Text style={s.footerPrimaryText}>Log this meal</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : mode === "search" ? (
            <View key="log-search" style={s.inputScreen}>
              <View style={s.secondaryHeader}>
                <ModeHeader onBack={() => setMode("input")} styles={s} themeMode={themeMode} title="Search foods" />
              </View>
              <ScrollView
                contentContainerStyle={s.secondaryBodyContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                style={s.inputBody}
              >
                <View style={s.searchBox}>
                  <Ionicons color={c.textMuted} name="search" size={16} />
                  <TextInput
                    autoFocus
                    onChangeText={setSearchQuery}
                    placeholder="Search branded or common foods"
                    placeholderTextColor={c.textMuted}
                    style={s.searchInput}
                    value={searchQuery}
                  />
                </View>
                {searching ? (
                  [0, 1, 2, 3, 4, 5].map((i) => (
                    <View key={`sk-${i}`} style={s.foodSkeleton}>
                      <View style={s.foodSkeletonLineWide} />
                      <View style={s.foodSkeletonLineNarrow} />
                    </View>
                  ))
                ) : searchError ? (
                  <Pressable onPress={() => setSearchNonce((n) => n + 1)} style={s.searchStatus}>
                    <Ionicons color={c.textMuted} name="cloud-offline-outline" size={22} />
                    <Text style={s.searchStatusTitle}>Couldn't load foods</Text>
                    <Text style={s.searchStatusHint}>Tap to try again</Text>
                  </Pressable>
                ) : searchQuery.trim() && displayedSearchResults.length === 0 ? (
                  <View style={s.searchStatus}>
                    <Ionicons color={c.textMuted} name="search-outline" size={22} />
                    <Text style={s.searchStatusTitle}>No matches for “{searchQuery.trim()}”</Text>
                    <Text style={s.searchStatusHint}>Try a simpler name, or log it as a whole meal.</Text>
                  </View>
                ) : (
                  <>
                    {!searchQuery.trim() && displayedSearchResults.length ? (
                      <Text style={s.searchRecLabel}>Recommended</Text>
                    ) : null}
                    {displayedSearchResults.map((food) => (
                      <Pressable
                        disabled={portionBusyId === food.id}
                        key={`food-${food.id}`}
                        onPress={() => void pickSearchFood(food)}
                        style={s.foodResult}
                      >
                        <View style={s.foodResultText}>
                          <Text numberOfLines={1} style={s.foodName}>{food.name}</Text>
                          <Text numberOfLines={1} style={s.foodMeta}>
                            {[food.brand, food.serving_size_label].filter(Boolean).join(" · ") || "Common food"}
                          </Text>
                        </View>
                        {portionBusyId === food.id ? (
                          <ActivityIndicator color={c.primary} size="small" />
                        ) : (
                          <Text style={s.foodCals}>{roundMacro(food.kcal_per_serving)} cal</Text>
                        )}
                      </Pressable>
                    ))}
                  </>
                )}
              </ScrollView>
            </View>
          ) : (
          <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {mode === "portion" && portionFood ? (
              <View style={s.modePanel}>
                <ModeHeader
                  onBack={() => {
                    setPortionFood(null);
                    setMode("search");
                  }}
                  styles={s}
                  themeMode={themeMode}
                  title="Choose portion"
                />
                <Text style={s.portionFoodName}>{portionFood.name}</Text>
                {portionFood.brand ? <Text style={s.foodMeta}>{portionFood.brand}</Text> : null}
                <View style={s.portionChipWrap}>
                  {(portionFood.portions ?? []).map((portion) => (
                    <Pressable
                      key={`${portion.label}-${portion.gram_weight}`}
                      onPress={() => addDetailsToReview(portionFood, portion)}
                      style={s.portionChip}
                    >
                      <Text style={s.portionChipTitle}>{portion.label}</Text>
                      <Text style={s.portionChipMeta}>
                        {roundMacro(
                          buildMealFromFoodDetails(portionFood, portion).totalMacros.calories,
                        )}{" "}
                        cal
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {mode === "quick" ? (
              <View style={s.modePanel}>
                <ModeHeader onBack={() => setMode("input")} styles={s} themeMode={themeMode} title="Quick add calories" />
                <TextInput
                  onChangeText={setQuickName}
                  placeholder="Name, optional"
                  placeholderTextColor={c.textMuted}
                  style={s.textField}
                  value={quickName}
                />
                <View style={s.macroInputRow}>
                  <MacroDraftInput label="Cal" onChange={setQuickCalories} placeholderColor={c.textMuted} styles={s} value={quickCalories} />
                  <MacroDraftInput label="Protein" onChange={setQuickProtein} placeholderColor={c.textMuted} styles={s} value={quickProtein} />
                  <MacroDraftInput label="Carbs" onChange={setQuickCarbs} placeholderColor={c.textMuted} styles={s} value={quickCarbs} />
                  <MacroDraftInput label="Fat" onChange={setQuickFat} placeholderColor={c.textMuted} styles={s} value={quickFat} />
                </View>
                <Pressable disabled={submitting} onPress={() => void submitQuickAdd()} style={[s.primaryBtn, submitting ? s.btnDisabled : null]}>
                  {submitting ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>{addLogLabel}</Text>}
                </Pressable>
                <Pressable onPress={reviewQuickAdd} style={s.secondaryBtn}>
                  <Ionicons color={c.primary} name="create-outline" size={16} />
                  <Text style={s.secondaryBtnText}>Review first</Text>
                </Pressable>
                <Notice error={parseError} styles={s} themeMode={themeMode} />
              </View>
            ) : null}

            {mode === "review" && meal ? (
              <View style={s.modePanel}>
                <ModeHeader onBack={() => setMode("input")} styles={s} themeMode={themeMode} title="Review meal" />
                <TextInput
                  onChangeText={(value) => setMeal((current) => (current ? { ...current, name: value } : current))}
                  placeholder="Meal name"
                  placeholderTextColor={c.textMuted}
                  style={s.textField}
                  value={meal.name || ""}
                />

                {[...meal.items]
                  .sort((a, b) => {
                    const rank = (confidence: ParsedFoodItem["confidence"]) =>
                      confidence === "low" ? 0 : confidence === "medium" ? 1 : 2;
                    return rank(a.confidence) - rank(b.confidence);
                  })
                  .map((item) => (
                    <EditableFoodRow
                      compact={item.confidence === "high"}
                      item={item}
                      key={item.id}
                      onChange={(patch) => setMeal((current) => (current ? updateMealItem(current, item.id, patch) : current))}
                      onDelete={() => setMeal((current) => (current ? removeMealItem(current, item.id) : current))}
                      styles={s}
                      themeMode={themeMode}
                    />
                  ))}

                <Pressable onPress={() => setMode("search")} style={s.addItemBtn}>
                  <Ionicons color={c.primary} name="add-circle-outline" size={17} />
                  <Text style={s.addItemText}>Add item</Text>
                </Pressable>

                <View style={s.totalBar}>
                  <Text style={s.totalLabel}>Total</Text>
                  <Text style={s.totalText}>{formatMacroSummary(meal.totalMacros)}</Text>
                </View>

                <Notice error={parseError} styles={s} text={savedNotice} themeMode={themeMode} />

                <Pressable disabled={submitting} onPress={() => void submitMeal()} style={[s.primaryBtn, submitting ? s.btnDisabled : null]}>
                  {submitting ? (
                    <ActivityIndicator color={c.surface} size="small" />
                  ) : (
                    <Text style={s.primaryBtnText}>{editingLogId ? "Save changes" : addLogLabel}</Text>
                  )}
                </Pressable>
                {!editingLogId ? (
                  <Pressable onPress={() => void saveMealOnly()} style={s.secondaryBtn}>
                    <Ionicons color={c.primary} name="bookmark-outline" size={16} />
                    <Text style={s.secondaryBtnText}>Save as meal</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
    {BarcodeScanModal ? (
      <BarcodeScanModal
        onClose={() => setBarcodeScanVisible(false)}
        onScanned={(value) => void lookupBarcode(value)}
        themeMode={themeMode}
        visible={barcodeScanVisible}
      />
    ) : null}
  </>
  );
}

type FabAction = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
  busy?: boolean;
};

function MethodFab({
  actions,
  styles,
  themeMode,
}: {
  actions: FabAction[];
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const c = getTheme(themeMode).colors;
  const [open, setOpen] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(anim, {
      toValue: open ? 1 : 0,
      useNativeDriver: true,
      friction: 7,
      tension: 90,
    }).start();
  }, [anim, open]);

  const rotate = anim.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "135deg"] });

  return (
    <>
      {open ? (
        <Pressable
          accessibilityLabel="Close more logging options"
          onPress={() => setOpen(false)}
          style={styles.fabBackdrop}
        />
      ) : null}
      <View pointerEvents="box-none" style={styles.fabWrap}>
        {actions.map((action, index) => {
          const translateY = anim.interpolate({
            inputRange: [0, 1],
            outputRange: [0, -((index + 1) * 62)],
          });
          return (
            <Animated.View
              key={action.label}
              pointerEvents={open ? "auto" : "none"}
              style={[
                styles.fabAction,
                { opacity: anim, transform: [{ translateY }, { scale: anim }] },
              ]}
            >
              <View style={styles.fabActionLabel}>
                <Text style={styles.fabActionLabelText}>{action.label}</Text>
              </View>
              <Pressable
                accessibilityLabel={action.label}
                accessibilityRole="button"
                disabled={action.busy}
                onPress={() => {
                  setOpen(false);
                  action.onPress();
                }}
                style={[styles.fabActionBtn, action.active ? styles.fabActionBtnActive : null]}
              >
                {action.busy ? (
                  <ActivityIndicator color={c.primary} size="small" />
                ) : (
                  <Ionicons color={action.active ? c.surface : c.primary} name={action.icon} size={20} />
                )}
              </Pressable>
            </Animated.View>
          );
        })}
        <Pressable
          accessibilityLabel="More logging options"
          accessibilityRole="button"
          onPress={() => setOpen((v) => !v)}
          style={styles.fabMain}
        >
          <Animated.View style={{ transform: [{ rotate }] }}>
            <Ionicons color={c.surface} name="add" size={26} />
          </Animated.View>
        </Pressable>
      </View>
    </>
  );
}

function ModeHeader({
  onBack,
  styles,
  themeMode,
  title,
}: {
  onBack: () => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
  title: string;
}) {
  const theme = getTheme(themeMode);
  return (
    <View style={styles.modeHeader}>
      <Pressable hitSlop={10} onPress={onBack} style={styles.backBtn}>
        <Ionicons color={theme.colors.textMuted} name="chevron-back" size={19} />
      </Pressable>
      <Text style={styles.modeTitle}>{title}</Text>
    </View>
  );
}

function RecentMeals({
  meals,
  onPick,
  styles,
  themeMode,
}: {
  meals: ParsedMeal[];
  onPick: (meal: ParsedMeal) => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  if (!meals.length) return null;
  const c = getTheme(themeMode).colors;
  return (
    <View style={styles.recentBlock}>
      <View style={styles.recentHead}>
        <Ionicons color={c.textMuted} name="time-outline" size={14} />
        <Text style={styles.recentTitle}>Recent meals</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recentRow}>
        {meals.map((meal) => (
          <Pressable
            accessibilityLabel={`Reuse ${meal.name || "recent meal"}`}
            accessibilityRole="button"
            key={meal.id}
            onPress={() => onPick(meal)}
            style={styles.recentChip}
          >
            <Text numberOfLines={1} style={styles.recentChipTitle}>{meal.name || "Saved meal"}</Text>
            <Text numberOfLines={1} style={styles.recentChipMeta}>{roundMacro(meal.totalMacros.calories)} cal · {roundMacro(meal.totalMacros.protein)}g p</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function SavedMeals({
  meals,
  onPick,
  styles,
  themeMode,
}: {
  meals: NutritionSavedMeal[];
  onPick: (meal: NutritionSavedMeal) => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  if (!meals.length) return null;
  const c = getTheme(themeMode).colors;
  return (
    <View style={styles.recentBlock}>
      <View style={styles.recentHead}>
        <Ionicons color={c.textMuted} name="bookmark-outline" size={14} />
        <Text style={styles.recentTitle}>Saved meals</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recentRow}>
        {meals.map((meal) => (
          <Pressable
            accessibilityLabel={`Reuse saved meal ${meal.name}`}
            accessibilityRole="button"
            key={meal.id}
            onPress={() => onPick(meal)}
            style={styles.recentChip}
          >
            <Text numberOfLines={1} style={styles.recentChipTitle}>{meal.name}</Text>
            <Text numberOfLines={1} style={styles.recentChipMeta}>
              {roundMacro(meal.total_calories)} cal · {roundMacro(meal.total_protein_g)}g p
            </Text>
          </Pressable>
        ))}
      </ScrollView>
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
      <Ionicons color={error ? theme.colors.error : theme.colors.primary} name={error ? "alert-circle-outline" : "checkmark-circle-outline"} size={16} />
      <Text style={[styles.noticeText, error ? styles.noticeTextError : null]}>{value}</Text>
    </View>
  );
}

function MacroDraftInput({
  label,
  onChange,
  placeholderColor,
  styles,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  placeholderColor: string;
  styles: ReturnType<typeof createStyles>;
  value: string;
}) {
  return (
    <View style={styles.macroInputCell}>
      <Text style={styles.macroInputLabel}>{label}</Text>
      <TextInput
        keyboardType="numeric"
        onChangeText={onChange}
        placeholder="0"
        placeholderTextColor={placeholderColor}
        style={styles.macroInput}
        value={value}
      />
    </View>
  );
}

function portionStep(item: ParsedFoodItem): number {
  const unit = item.unit.trim().toLowerCase();
  if (unit === "g" || unit === "gram" || unit === "grams" || unit.startsWith("g ")) {
    if (item.amount >= 100) return 25;
    if (item.amount >= 20) return 10;
    return 5;
  }
  if (unit === "ml" || unit === "oz" || unit.includes("cup") || unit.includes("tbsp") || unit.includes("tsp")) {
    return 0.5;
  }
  return 1;
}

function nudgeAmount(item: ParsedFoodItem, direction: 1 | -1): number {
  const step = portionStep(item);
  const next = Math.max(0, Math.round((item.amount + direction * step) * 10) / 10);
  return next;
}

function EditableFoodRow({
  compact = false,
  item,
  onChange,
  onDelete,
  styles,
  themeMode,
}: {
  compact?: boolean;
  item: ParsedFoodItem;
  onChange: (patch: Partial<ParsedFoodItem>) => void;
  onDelete: () => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const [showMacros, setShowMacros] = useState(item.confidence === "low");
  const [editingDetails, setEditingDetails] = useState(!compact || item.confidence === "low");

  useEffect(() => {
    if (item.confidence === "low") {
      setEditingDetails(true);
      setShowMacros(true);
    }
  }, [item.confidence]);

  const applyAmount = (nextAmount: number) => {
    onChange(patchItemAmount(item, nextAmount));
  };

  const portionControls = (
    <View style={styles.portionStepper}>
      <Pressable
        accessibilityLabel="Decrease portion"
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => applyAmount(nudgeAmount(item, -1))}
        style={styles.stepperBtn}
      >
        <Ionicons color={c.textPrimary} name="remove" size={18} />
      </Pressable>
      <View style={styles.stepperCenter}>
        <TextInput
          accessibilityLabel="Portion amount"
          keyboardType="decimal-pad"
          onChangeText={(value) => applyAmount(numeric(value))}
          style={styles.stepperAmount}
          value={formatAmount(item.amount)}
        />
        <Text style={styles.stepperUnit}>{item.unit || "serving"}</Text>
      </View>
      <Pressable
        accessibilityLabel="Increase portion"
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => applyAmount(nudgeAmount(item, 1))}
        style={styles.stepperBtn}
      >
        <Ionicons color={c.textPrimary} name="add" size={18} />
      </Pressable>
    </View>
  );

  if (!editingDetails) {
    return (
      <View style={[styles.foodRow, styles.foodRowCompact, item.confidence === "low" ? styles.foodRowLow : null]}>
        <Pressable onPress={() => setEditingDetails(true)} style={styles.foodRowHead}>
          <Text numberOfLines={1} style={styles.foodNameInput}>{item.name}</Text>
          <View style={styles.foodRowActions}>
            <View style={[styles.confidencePill, styles.confidenceHigh]}>
              <Text style={styles.confidenceText}>{item.confidence}</Text>
            </View>
            <Pressable accessibilityLabel="Delete food" hitSlop={10} onPress={onDelete}>
              <Ionicons color={c.textMuted} name="trash-outline" size={18} />
            </Pressable>
          </View>
        </Pressable>
        {portionControls}
        <Text style={styles.compactMacroText}>{formatMacroSummary(item.macros)}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.foodRow, item.confidence === "low" ? styles.foodRowLow : null]}>
      <View style={styles.foodRowHead}>
        <TextInput
          onChangeText={(value) => onChange({ name: value })}
          placeholder="Food"
          placeholderTextColor={c.textMuted}
          style={styles.foodNameInput}
          value={item.name}
        />
        <View style={styles.foodRowActions}>
          <View style={[styles.confidencePill, item.confidence === "low" ? styles.confidenceLow : item.confidence === "high" ? styles.confidenceHigh : null]}>
            <Text style={styles.confidenceText}>{item.confidence}</Text>
          </View>
          <Pressable accessibilityLabel="Delete food" hitSlop={10} onPress={onDelete}>
            <Ionicons color={c.textMuted} name="trash-outline" size={18} />
          </Pressable>
        </View>
      </View>
      {item.brand ? <Text style={styles.brandText}>{item.brand}</Text> : null}

      <Text style={styles.fieldLabel}>Portion</Text>
      {portionControls}

      <View style={styles.unitEditRow}>
        <Text style={styles.fieldLabel}>Unit</Text>
        <TextInput
          onChangeText={(value) => onChange({ unit: value })}
          placeholder="serving"
          placeholderTextColor={c.textMuted}
          style={styles.unitEditInput}
          value={item.unit}
        />
      </View>

      <Text style={styles.compactMacroText}>{formatMacroSummary(item.macros)}</Text>

      <Pressable
        accessibilityRole="button"
        onPress={() => setShowMacros((v) => !v)}
        style={styles.macrosToggle}
      >
        <Ionicons color={c.primary} name={showMacros ? "chevron-up" : "chevron-down"} size={16} />
        <Text style={styles.macrosToggleText}>{showMacros ? "Hide macros" : "Adjust macros"}</Text>
      </Pressable>

      {showMacros ? (
        <View style={styles.macroInputRow}>
          <MacroEditInput
            label="Cal"
            onChange={(value) =>
              onChange(patchItemMacros(item, { ...item.macros, calories: roundMacro(value) }))
            }
            placeholderColor={c.textMuted}
            styles={styles}
            value={item.macros.calories}
          />
          <MacroEditInput
            label="Protein"
            onChange={(value) =>
              onChange(patchItemMacros(item, { ...item.macros, protein: roundMacro(value) }))
            }
            placeholderColor={c.textMuted}
            styles={styles}
            value={item.macros.protein}
          />
          <MacroEditInput
            label="Carbs"
            onChange={(value) =>
              onChange(patchItemMacros(item, { ...item.macros, carbs: roundMacro(value) }))
            }
            placeholderColor={c.textMuted}
            styles={styles}
            value={item.macros.carbs}
          />
          <MacroEditInput
            label="Fat"
            onChange={(value) =>
              onChange(patchItemMacros(item, { ...item.macros, fat: roundMacro(value) }))
            }
            placeholderColor={c.textMuted}
            styles={styles}
            value={item.macros.fat}
          />
        </View>
      ) : null}

      {item.assumptions?.length ? (
        <View style={styles.assumptionRow}>
          <Ionicons color={c.warning} name="alert-circle-outline" size={14} />
          <Text style={styles.assumptionText}>{item.assumptions.join(" · ")}</Text>
        </View>
      ) : null}

      {compact && item.confidence === "high" ? (
        <Pressable onPress={() => setEditingDetails(false)}>
          <Text style={styles.collapseHint}>Collapse</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function MacroEditInput({
  label,
  onChange,
  placeholderColor,
  styles,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  placeholderColor: string;
  styles: ReturnType<typeof createStyles>;
  value: number;
}) {
  return (
    <View style={styles.macroInputCell}>
      <Text style={styles.macroInputLabel}>{label}</Text>
      <TextInput
        keyboardType="numeric"
        onChangeText={onChange}
        placeholder="0"
        placeholderTextColor={placeholderColor}
        style={styles.macroInput}
        value={String(roundMacro(value))}
      />
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  return StyleSheet.create({
    modalRoot: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 10,
    },
    headerText: { flex: 1, minWidth: 0 },
    title: { fontFamily: F.black, fontSize: 26, color: c.textPrimary, letterSpacing: -0.6 },
    subtitle: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 3, lineHeight: 17 },
    iconBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
      marginTop: 2,
    },
    inputScreen: {
      flex: 1,
      minHeight: 0,
    },
    inputBody: {
      flex: 1,
      minHeight: 0,
    },
    inputBodyContent: {
      paddingHorizontal: 20,
      paddingBottom: 10,
    },
    secondaryHeader: {
      paddingHorizontal: 20,
      paddingBottom: 4,
    },
    secondaryBodyContent: {
      paddingHorizontal: 20,
      paddingBottom: 24,
      gap: 10,
    },
    composeCard: {
      borderRadius: 20,
      padding: 14,
      marginBottom: 10,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      overflow: "hidden",
    },
    composeHead: { gap: 1, marginBottom: 10 },
    composeEyebrow: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    composeHint: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    nlInput: {
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 12,
      marginBottom: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 22,
    },
    exampleRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    exampleChip: {
      maxWidth: "100%",
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    exampleChipText: { fontFamily: F.medium, fontSize: 12, color: c.textSecondary },
    fabBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.35)",
      zIndex: 5,
    },
    fabWrap: {
      position: "absolute",
      right: 20,
      bottom: 92,
      alignItems: "flex-end",
      zIndex: 6,
    },
    fabMain: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    fabAction: {
      position: "absolute",
      right: 4,
      bottom: 4,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    fabActionBtn: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.25)",
      ...theme.shadows.card,
    },
    fabActionBtnActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    fabActionLabel: {
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      ...theme.shadows.card,
    },
    fabActionLabelText: { fontFamily: F.bold, fontSize: 12, color: c.textPrimary },
    loadingCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    loadingText: { fontFamily: F.semiBold, fontSize: 13, color: c.textMuted },
    footer: {
      flexShrink: 0,
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: Platform.OS === "ios" ? 10 : 16,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderSoft,
      backgroundColor: c.background,
    },
    footerPrimaryBtn: {
      minHeight: 50,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 16,
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    footerPrimaryBtnDisabled: { opacity: 0.45 },
    footerPrimaryText: { fontFamily: F.bold, fontSize: 16, color: c.surface },
    content: { padding: 18, gap: 14, paddingBottom: 34 },
    modePanel: { gap: 12 },
    modeHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
    backBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    modeTitle: { fontFamily: F.bold, fontSize: 18, color: c.textPrimary },
    textField: {
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 11,
      fontFamily: F.medium,
      fontSize: 14,
    },
    searchBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 12,
      minHeight: 46,
      paddingHorizontal: 11,
      backgroundColor: c.surfaceMuted,
    },
    searchInput: { flex: 1, fontFamily: F.medium, fontSize: 14, color: c.textPrimary, paddingVertical: 8 },
    searchLauncher: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      minHeight: 48,
      paddingHorizontal: 14,
      marginBottom: 12,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    searchLauncherText: { flex: 1, fontFamily: F.medium, fontSize: 14, color: c.textMuted },
    searchRecLabel: {
      fontFamily: F.semiBold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
      marginTop: 4,
      marginBottom: 2,
    },
    foodSkeleton: {
      borderRadius: 12,
      padding: 12,
      gap: 8,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    foodSkeletonLineWide: {
      height: 12,
      width: "62%",
      borderRadius: 6,
      backgroundColor: c.surfaceMuted,
    },
    foodSkeletonLineNarrow: {
      height: 10,
      width: "38%",
      borderRadius: 5,
      backgroundColor: c.surfaceMuted,
    },
    searchStatus: {
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 40,
      paddingHorizontal: 20,
    },
    searchStatusTitle: {
      fontFamily: F.semiBold,
      fontSize: 15,
      color: c.textPrimary,
      textAlign: "center",
    },
    searchStatusHint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
      textAlign: "center",
    },
    foodResult: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 12,
      padding: 11,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    foodResultText: { flex: 1, minWidth: 0 },
    foodName: { fontFamily: F.bold, fontSize: 14, color: c.textPrimary },
    foodMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted, marginTop: 2 },
    foodCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    macroInputRow: { flexDirection: "row", gap: 8 },
    macroInputCell: { flex: 1, gap: 4, minWidth: 0 },
    macroInputLabel: { fontFamily: F.bold, fontSize: 9, letterSpacing: 0, textTransform: "uppercase", color: c.textMuted },
    macroInput: {
      minHeight: 40,
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 6,
      paddingVertical: 8,
      fontFamily: F.bold,
      fontSize: 13,
      textAlign: "center",
    },
    primaryBtn: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    primaryBtnText: { fontFamily: F.bold, fontSize: 14, color: c.surface },
    secondaryBtn: {
      minHeight: 46,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.35)" : "rgba(71,88,240,0.25)",
      backgroundColor: c.surface,
    },
    secondaryBtnText: { fontFamily: F.bold, fontSize: 13, color: c.primary },
    btnDisabled: { opacity: 0.55 },
    foodRow: {
      borderRadius: 14,
      padding: 12,
      gap: 9,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    foodRowCompact: { gap: 4, paddingVertical: 10 },
    foodRowLow: {
      borderColor: isDark ? "rgba(232,152,144,0.45)" : "rgba(197,31,45,0.28)",
      backgroundColor: isDark ? "rgba(232,152,144,0.08)" : "rgba(197,31,45,0.05)",
    },
    compactMacroText: { fontFamily: F.medium, fontSize: 12, color: c.textMuted },
    portionFoodName: { fontFamily: F.bold, fontSize: 17, color: c.textPrimary },
    portionChipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    portionChip: {
      minWidth: "47%",
      flexGrow: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 11,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      gap: 3,
    },
    portionChipTitle: { fontFamily: F.semiBold, fontSize: 13, color: c.textPrimary },
    portionChipMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    foodRowHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    foodNameInput: {
      flex: 1,
      minHeight: 36,
      borderRadius: 10,
      paddingHorizontal: 9,
      paddingVertical: 7,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    foodRowActions: { flexDirection: "row", alignItems: "center", gap: 8 },
    confidencePill: {
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 5,
      backgroundColor: isDark ? "rgba(217,195,153,0.14)" : "rgba(76,94,102,0.1)",
    },
    confidenceHigh: { backgroundColor: isDark ? "rgba(49,196,141,0.14)" : "rgba(44,182,125,0.12)" },
    confidenceLow: { backgroundColor: isDark ? "rgba(232,152,144,0.14)" : "rgba(197,31,45,0.1)" },
    confidenceText: { fontFamily: F.bold, fontSize: 10, color: c.textSecondary, textTransform: "uppercase" },
    brandText: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    amountRow: { flexDirection: "row", gap: 8 },
    amountCell: { flex: 1, gap: 4 },
    unitCell: { flex: 1.35, gap: 4 },
    fieldLabel: { fontFamily: F.bold, fontSize: 9, textTransform: "uppercase", color: c.textMuted },
    portionStepper: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      borderRadius: 14,
      paddingVertical: 8,
      paddingHorizontal: 8,
      backgroundColor: c.surfaceMuted,
    },
    stepperBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.06)",
    },
    stepperCenter: { flex: 1, alignItems: "center", gap: 2 },
    stepperAmount: {
      minWidth: 64,
      textAlign: "center",
      fontFamily: F.black,
      fontSize: 22,
      color: c.textPrimary,
      paddingVertical: 0,
    },
    stepperUnit: { fontFamily: F.semiBold, fontSize: 12, color: c.textMuted },
    unitEditRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    unitEditInput: {
      flex: 1,
      minHeight: 36,
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 9,
      paddingVertical: 7,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    macrosToggle: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 4,
    },
    macrosToggleText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    collapseHint: { fontFamily: F.semiBold, fontSize: 12, color: c.textMuted, textAlign: "center", paddingTop: 2 },
    smallInput: {
      minHeight: 38,
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 9,
      paddingVertical: 8,
      fontFamily: F.semiBold,
      fontSize: 13,
    },
    assumptionRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    assumptionText: { flex: 1, fontFamily: F.medium, fontSize: 11, lineHeight: 15, color: c.warning },
    addItemBtn: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 8,
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : "rgba(71,88,240,0.08)",
    },
    addItemText: { fontFamily: F.bold, fontSize: 12, color: c.primary },
    totalBar: {
      borderRadius: 14,
      padding: 13,
      gap: 3,
      backgroundColor: isDark ? "rgba(255,111,34,0.11)" : "rgba(71,88,240,0.08)",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.24)" : "rgba(71,88,240,0.16)",
    },
    totalLabel: { fontFamily: F.bold, fontSize: 10, letterSpacing: 0, textTransform: "uppercase", color: c.primary },
    totalText: { fontFamily: F.bold, fontSize: 15, lineHeight: 20, color: c.textPrimary },
    notice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 9,
      backgroundColor: isDark ? "rgba(255,111,34,0.1)" : "rgba(71,88,240,0.08)",
    },
    noticeError: { backgroundColor: c.errorSoft },
    noticeText: { flex: 1, fontFamily: F.medium, fontSize: 12, color: c.textSecondary },
    noticeTextError: { color: c.error },
    recentBlock: { gap: 8, marginBottom: 10 },
    recentHead: { flexDirection: "row", alignItems: "center", gap: 6 },
    recentTitle: { fontFamily: F.bold, fontSize: 11, color: c.textMuted, textTransform: "uppercase", letterSpacing: 0.8 },
    recentRow: { gap: 10, paddingRight: 4 },
    recentChip: {
      width: 168,
      borderRadius: 14,
      padding: 12,
      gap: 4,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    recentChipTitle: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    recentChipMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
  });
};
