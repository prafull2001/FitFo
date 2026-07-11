import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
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
  logClientNutrition,
  parseNutritionPhoto,
  searchNutritionFoods,
  transcribeNutritionSpeech,
} from "../../lib/api";
import {
  buildMealFromFood,
  buildParsedMealFromAiResult,
  buildQuickAddMeal,
  cloneMealForReuse,
  formatAmount,
  formatMacroSummary,
  loadRecentParsedMeals,
  removeMealItem,
  roundMacro,
  saveRecentParsedMeal,
  toNutritionLogInput,
  updateMealItem,
  withMealTotals,
  type MacroEstimate,
  type ParsedFoodItem,
  type ParsedMeal,
} from "../../lib/nutritionMealLogging";
import { getTheme, type ThemeMode } from "../../theme";
import type { NutritionFoodItem } from "../../types";

type LogMode = "input" | "review" | "search" | "quick";

const SPEECH_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 64000,
};

interface FoodLoggingModalProps {
  accessToken: string;
  clientId?: string | null;
  commonFoods?: NutritionFoodItem[];
  quickFoods?: NutritionFoodItem[];
  themeMode?: ThemeMode;
  visible: boolean;
  onClose: () => void;
  onLogged: () => Promise<void> | void;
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
  clientId,
  commonFoods = [],
  quickFoods = [],
  themeMode = "dark",
  visible,
  onClose,
  onLogged,
}: FoodLoggingModalProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const s = useMemo(() => createStyles(themeMode), [themeMode]);

  const [mode, setMode] = useState<LogMode>("input");
  const [mealText, setMealText] = useState("");
  const [meal, setMeal] = useState<ParsedMeal | null>(null);
  const [recentMeals, setRecentMeals] = useState<ParsedMeal[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NutritionFoodItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickCalories, setQuickCalories] = useState("");
  const [quickProtein, setQuickProtein] = useState("");
  const [quickCarbs, setQuickCarbs] = useState("");
  const [quickFat, setQuickFat] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 120);

  const refreshRecentMeals = useCallback(async () => {
    setRecentMeals(await loadRecentParsedMeals(clientId));
  }, [clientId]);

  useEffect(() => {
    if (visible) {
      void refreshRecentMeals();
    }
  }, [refreshRecentMeals, visible]);

  useEffect(() => {
    if (!visible || mode !== "search") return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      const q = searchQuery.trim();
      if (!q) {
        setSearchResults([]);
        return;
      }
      setSearching(true);
      void searchNutritionFoods(accessToken, q)
        .then((res) => setSearchResults(res.foods))
        .catch(() => setSearchResults(commonFoods))
        .finally(() => setSearching(false));
    }, 220);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [accessToken, commonFoods, mode, searchQuery, visible]);

  const resetModal = () => {
    setMode("input");
    setMealText("");
    setMeal(null);
    setParseError(null);
    setVoiceNotice(null);
    setSavedNotice(null);
    setSearchQuery("");
    setSearchResults([]);
    setQuickName("");
    setQuickCalories("");
    setQuickProtein("");
    setQuickCarbs("");
    setQuickFat("");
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
    setParseError(null);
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
      await logClientNutrition(accessToken, toNutritionLogInput(finalMeal));
      const nextRecent = await saveRecentParsedMeal(finalMeal, clientId);
      setRecentMeals(nextRecent);
      await onLogged();
      close();
    } catch {
      setParseError("Could not add this meal right now.");
    } finally {
      setSubmitting(false);
    }
  };

  const saveMealOnly = async () => {
    if (!meal || !meal.items.length) return;
    const nextRecent = await saveRecentParsedMeal(meal, clientId);
    setRecentMeals(nextRecent);
    setSavedNotice("Saved as meal.");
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

  const displayedSearchResults = searchQuery.trim()
    ? searchResults
    : [...quickFoods, ...commonFoods].slice(0, 8);

  return (
    <Modal animationType="slide" onRequestClose={close} presentationStyle="pageSheet" visible={visible}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalRoot}>
        <SafeAreaView style={s.modalRoot}>
          <View style={s.header}>
            <View>
              <Text style={s.title}>Log food</Text>
              <Text style={s.subtitle}>Log your whole meal in one sentence.</Text>
            </View>
            <Pressable accessibilityRole="button" hitSlop={10} onPress={close} style={s.iconBtn}>
              <Ionicons color={c.textPrimary} name="close" size={20} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {mode === "input" ? (
              <>
                <View style={s.heroInput}>
                  <View style={s.inputHead}>
                    <Ionicons color={c.primary} name="sparkles" size={18} />
                    <Text style={s.inputLabel}>Whole meal</Text>
                  </View>
                  <TextInput
                    multiline
                    onChangeText={(value) => {
                      setMealText(value);
                      setParseError(null);
                      setVoiceNotice(null);
                    }}
                    placeholder="Ex: 150g beef, 80g rice, guac cup, 2 Oikos"
                    placeholderTextColor={c.textMuted}
                    style={s.nlInput}
                    textAlignVertical="top"
                    value={mealText}
                  />
                </View>

                <View style={s.actionGrid}>
                  <ActionButton
                    busy={parsing}
                    icon="sparkles"
                    label="Parse with AI"
                    onPress={() => void parseWithAi()}
                    primary
                    styles={s}
                    themeMode={themeMode}
                  />
                  <ActionButton
                    busy={isTranscribing}
                    icon={isRecording ? "stop-circle" : "mic-outline"}
                    label={isRecording ? "Stop & log" : "Voice"}
                    onPress={handleVoicePress}
                    styles={s}
                    themeMode={themeMode}
                  />
                  <ActionButton
                    busy={photoBusy}
                    icon="camera-outline"
                    label="Photo"
                    onPress={handlePhotoPress}
                    styles={s}
                    themeMode={themeMode}
                  />
                  <ActionButton
                    icon="search"
                    label="Search manually"
                    onPress={() => {
                      setMode("search");
                      setParseError(null);
                    }}
                    styles={s}
                    themeMode={themeMode}
                  />
                  <ActionButton
                    icon="flash-outline"
                    label="Quick add calories"
                    onPress={() => {
                      setMode("quick");
                      setParseError(null);
                    }}
                    styles={s}
                    themeMode={themeMode}
                  />
                </View>

                <Notice error={parseError} styles={s} text={voiceNotice} themeMode={themeMode} />
                <RecentMeals meals={recentMeals} onPick={reuseMeal} styles={s} />
              </>
            ) : null}

            {mode === "search" ? (
              <View style={s.modePanel}>
                <ModeHeader onBack={() => setMode(meal ? "review" : "input")} styles={s} themeMode={themeMode} title="Search manually" />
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
                {searching ? <ActivityIndicator color={c.primary} size="small" /> : null}
                {displayedSearchResults.map((food) => (
                  <Pressable key={`food-${food.id}`} onPress={() => addFoodToReview(food)} style={s.foodResult}>
                    <View style={s.foodResultText}>
                      <Text numberOfLines={1} style={s.foodName}>{food.name}</Text>
                      <Text numberOfLines={1} style={s.foodMeta}>
                        {[food.brand, food.serving_size_label].filter(Boolean).join(" · ") || "Common food"}
                      </Text>
                    </View>
                    <Text style={s.foodCals}>{roundMacro(food.kcal_per_serving)} cal</Text>
                  </Pressable>
                ))}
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
                  {submitting ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>Add to today</Text>}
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

                {meal.items.map((item) => (
                  <EditableFoodRow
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
                  {submitting ? <ActivityIndicator color={c.surface} size="small" /> : <Text style={s.primaryBtnText}>Add to today</Text>}
                </Pressable>
                <Pressable onPress={() => void saveMealOnly()} style={s.secondaryBtn}>
                  <Ionicons color={c.primary} name="bookmark-outline" size={16} />
                  <Text style={s.secondaryBtnText}>Save as meal</Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ActionButton({
  busy,
  icon,
  label,
  onPress,
  primary = false,
  styles,
  themeMode,
}: {
  busy?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  primary?: boolean;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  return (
    <Pressable disabled={busy} onPress={onPress} style={[styles.actionBtn, primary ? styles.actionBtnPrimary : null]}>
      {busy ? (
        <ActivityIndicator color={primary ? theme.colors.surface : theme.colors.primary} size="small" />
      ) : (
        <Ionicons color={primary ? theme.colors.surface : theme.colors.primary} name={icon} size={16} />
      )}
      <Text style={[styles.actionBtnText, primary ? styles.actionBtnTextPrimary : null]}>{label}</Text>
    </Pressable>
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
}: {
  meals: ParsedMeal[];
  onPick: (meal: ParsedMeal) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  if (!meals.length) return null;
  return (
    <View style={styles.recentBlock}>
      <Text style={styles.recentTitle}>Recent meals</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recentRow}>
        {meals.map((meal) => (
          <Pressable key={meal.id} onPress={() => onPick(meal)} style={styles.recentChip}>
            <Text numberOfLines={1} style={styles.recentChipTitle}>{meal.name || "Saved meal"}</Text>
            <Text numberOfLines={1} style={styles.recentChipMeta}>{roundMacro(meal.totalMacros.calories)} cal · {roundMacro(meal.totalMacros.protein)}g p</Text>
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

function EditableFoodRow({
  item,
  onChange,
  onDelete,
  styles,
  themeMode,
}: {
  item: ParsedFoodItem;
  onChange: (patch: Partial<ParsedFoodItem>) => void;
  onDelete: () => void;
  styles: ReturnType<typeof createStyles>;
  themeMode: ThemeMode;
}) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  return (
    <View style={styles.foodRow}>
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
          <Pressable hitSlop={10} onPress={onDelete}>
            <Ionicons color={c.textMuted} name="trash-outline" size={18} />
          </Pressable>
        </View>
      </View>
      {item.brand ? <Text style={styles.brandText}>{item.brand}</Text> : null}
      <View style={styles.amountRow}>
        <View style={styles.amountCell}>
          <Text style={styles.fieldLabel}>Amount</Text>
          <TextInput
            keyboardType="decimal-pad"
            onChangeText={(value) => onChange({ amount: numeric(value) })}
            placeholder="1"
            placeholderTextColor={c.textMuted}
            style={styles.smallInput}
            value={formatAmount(item.amount)}
          />
        </View>
        <View style={styles.unitCell}>
          <Text style={styles.fieldLabel}>Unit</Text>
          <TextInput
            onChangeText={(value) => onChange({ unit: value })}
            placeholder="serving"
            placeholderTextColor={c.textMuted}
            style={styles.smallInput}
            value={item.unit}
          />
        </View>
      </View>
      <View style={styles.macroInputRow}>
        <MacroEditInput
          label="Cal"
          onChange={(value) => onChange({ macros: { ...item.macros, calories: roundMacro(value) } })}
          placeholderColor={c.textMuted}
          styles={styles}
          value={item.macros.calories}
        />
        <MacroEditInput
          label="Protein"
          onChange={(value) => onChange({ macros: { ...item.macros, protein: roundMacro(value) } })}
          placeholderColor={c.textMuted}
          styles={styles}
          value={item.macros.protein}
        />
        <MacroEditInput
          label="Carbs"
          onChange={(value) => onChange({ macros: { ...item.macros, carbs: roundMacro(value) } })}
          placeholderColor={c.textMuted}
          styles={styles}
          value={item.macros.carbs}
        />
        <MacroEditInput
          label="Fat"
          onChange={(value) => onChange({ macros: { ...item.macros, fat: roundMacro(value) } })}
          placeholderColor={c.textMuted}
          styles={styles}
          value={item.macros.fat}
        />
      </View>
      {item.assumptions?.length ? (
        <View style={styles.assumptionRow}>
          <Ionicons color={c.warning} name="alert-circle-outline" size={14} />
          <Text style={styles.assumptionText}>{item.assumptions.join(" · ")}</Text>
        </View>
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
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingHorizontal: 18,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    title: { fontFamily: F.black, fontSize: 25, color: c.textPrimary, letterSpacing: 0 },
    subtitle: { fontFamily: F.medium, fontSize: 12, color: c.textMuted, marginTop: 2 },
    iconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surfaceMuted,
    },
    content: { padding: 18, gap: 14, paddingBottom: 34 },
    heroInput: {
      borderRadius: 18,
      padding: 14,
      gap: 10,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: isDark ? "rgba(255,111,34,0.28)" : "rgba(71,88,240,0.18)",
      ...theme.shadows.card,
    },
    inputHead: { flexDirection: "row", alignItems: "center", gap: 8 },
    inputLabel: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    nlInput: {
      minHeight: 126,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 22,
    },
    actionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    actionBtn: {
      width: "48.4%",
      minHeight: 46,
      borderRadius: 13,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 7,
      paddingHorizontal: 10,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    actionBtnPrimary: { backgroundColor: c.primary, borderColor: c.primary },
    actionBtnText: { fontFamily: F.bold, fontSize: 12, color: c.textPrimary, textAlign: "center" },
    actionBtnTextPrimary: { color: c.surface },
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
    recentBlock: { gap: 8 },
    recentTitle: { fontFamily: F.bold, fontSize: 12, color: c.textMuted, textTransform: "uppercase" },
    recentRow: { gap: 9, paddingRight: 8 },
    recentChip: {
      width: 172,
      borderRadius: 13,
      padding: 11,
      gap: 3,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    recentChipTitle: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    recentChipMeta: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
  });
};
