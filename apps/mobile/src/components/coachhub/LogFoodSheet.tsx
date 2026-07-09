import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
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
import { getTheme, type ThemeMode } from "../../theme";
import { useDeviceInsets } from "../../lib/appInsets";
import { COACHING_PAGE } from "../coaching/coachingTabStyles";
import {
  askNutritionAi,
  logClientNutrition,
  searchNutritionFoods,
  transcribeNutritionSpeech,
  type NutritionLogInput,
} from "../../lib/api";
import type { NutritionFoodItem } from "../../types";

const SPEECH_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 64000,
};

type LogStep = "pick" | "search" | "describe" | "photo";

interface LogFoodSheetProps {
  visible: boolean;
  accessToken: string;
  quickFoods: NutritionFoodItem[];
  onClose: () => void;
  onLogged: () => void | Promise<void>;
  themeMode?: ThemeMode;
}

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

const LOG_OPTIONS: ReadonlyArray<{
  step: LogStep;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
}> = [
  {
    step: "search",
    icon: "search-outline",
    title: "Search",
    subtitle: "Find a food or enter macros",
  },
  {
    step: "describe",
    icon: "mic-outline",
    title: "Say it",
    subtitle: "Describe what you ate",
  },
  {
    step: "photo",
    icon: "camera-outline",
    title: "Photo",
    subtitle: "Snap or pick a meal photo",
  },
];

export function LogFoodSheet({
  visible,
  accessToken,
  quickFoods,
  onClose,
  onLogged,
  themeMode = "dark",
}: LogFoodSheetProps) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = theme.mode === "dark";
  const insets = useDeviceInsets();
  const s = useMemo(() => createStyles(themeMode), [themeMode]);

  const [step, setStep] = useState<LogStep>("pick");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NutritionFoodItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [mealName, setMealName] = useState("");
  const [calories, setCalories] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fat, setFat] = useState("");
  const [describeText, setDescribeText] = useState("");
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const describeInputRef = useRef<TextInput>(null);
  const recorder = useAudioRecorder(SPEECH_RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 120);

  const reset = useCallback(() => {
    setStep("pick");
    setSearchQuery("");
    setSearchResults([]);
    setMealName("");
    setCalories("");
    setProtein("");
    setCarbs("");
    setFat("");
    setDescribeText("");
    setPhotoUri(null);
    setAiLoading(false);
    setSubmitting(false);
    setIsRecording(false);
    setIsTranscribing(false);
    setSpeechError(null);
  }, []);

  const handleClose = useCallback(() => {
    if (submitting || aiLoading || isTranscribing) return;
    if (recorderState.isRecording) {
      void recorder.stop().catch(() => {});
    }
    reset();
    onClose();
  }, [aiLoading, isTranscribing, onClose, recorder, recorderState.isRecording, reset, submitting]);

  useEffect(() => {
    if (!visible) {
      reset();
    }
  }, [reset, visible]);

  useEffect(() => {
    if (!visible || step !== "search") return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setSearching(true);
      void searchNutritionFoods(accessToken, searchQuery)
        .then((res) => setSearchResults(res.foods))
        .catch(() => setSearchResults(quickFoods))
        .finally(() => setSearching(false));
    }, 220);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [accessToken, quickFoods, searchQuery, step, visible]);

  const applyFood = (food: NutritionFoodItem) => {
    setMealName(food.name);
    setCalories(food.kcal_per_serving != null ? String(Math.round(num(food.kcal_per_serving))) : "");
    setProtein(food.protein_g != null ? String(Math.round(num(food.protein_g))) : "");
    setCarbs(food.carbs_g != null ? String(Math.round(num(food.carbs_g))) : "");
    setFat(food.fat_g != null ? String(Math.round(num(food.fat_g))) : "");
    setSearchQuery(food.name);
    setStep("search");
  };

  const applyParsed = (parsed: {
    meal_name?: string;
    calories?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  }) => {
    setMealName(parsed.meal_name ?? "");
    setCalories(parsed.calories ? String(parsed.calories) : "");
    setProtein(parsed.protein_g ? String(parsed.protein_g) : "");
    setCarbs(parsed.carbs_g ? String(parsed.carbs_g) : "");
    setFat(parsed.fat_g ? String(parsed.fat_g) : "");
    setStep("search");
  };

  const parseDescription = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await askNutritionAi(accessToken, trimmed, "parse_meal");
      if (res.mode === "parse_meal") {
        applyParsed(res.result);
      }
    } finally {
      setAiLoading(false);
    }
  };

  const stopRecordingAndTranscribe = useCallback(async () => {
    if (isTranscribing) return;
    setSpeechError(null);
    try {
      if (recorderState.isRecording) {
        await recorder.stop();
      }
    } catch {
      setSpeechError("Couldn't save that recording. Please try again.");
      setIsRecording(false);
      return;
    }

    const uri = recorder.uri;
    setIsRecording(false);
    if (!uri) {
      setSpeechError("That recording was empty. Please try again.");
      return;
    }

    setIsTranscribing(true);
    try {
      const { text } = await transcribeNutritionSpeech(accessToken, uri);
      const trimmed = text.trim();
      if (!trimmed) {
        setSpeechError("We didn't catch that. Try again or type it.");
        return;
      }
      setDescribeText(trimmed);
      describeInputRef.current?.focus();
    } catch (error) {
      setSpeechError(
        error instanceof Error ? error.message : "Couldn't transcribe that clip.",
      );
    } finally {
      setIsTranscribing(false);
    }
  }, [accessToken, isTranscribing, recorder, recorderState.isRecording]);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing || aiLoading) return;
    setSpeechError(null);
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
    } catch {
      setSpeechError("Couldn't start recording. Please try again.");
      setIsRecording(false);
    }
  }, [aiLoading, isRecording, isTranscribing, recorder]);

  const handleSpeechPress = useCallback(() => {
    if (isTranscribing) return;
    if (isRecording || recorderState.isRecording) {
      void stopRecordingAndTranscribe();
      return;
    }
    void startRecording();
  }, [
    isRecording,
    isTranscribing,
    recorderState.isRecording,
    startRecording,
    stopRecordingAndTranscribe,
  ]);

  const submitLog = async (entry?: NutritionLogInput) => {
    const payload: NutritionLogInput = entry ?? {
      meal_name: mealName.trim() || undefined,
      calories: calories ? Math.round(num(calories)) : undefined,
      protein_g: protein ? Math.round(num(protein)) : undefined,
      carbs_g: carbs ? Math.round(num(carbs)) : undefined,
      fat_g: fat ? Math.round(num(fat)) : undefined,
      food_name: mealName.trim() || undefined,
    };
    if (!payload.meal_name && !payload.calories && !payload.protein_g) return;
    setSubmitting(true);
    try {
      await logClientNutrition(accessToken, payload);
      await onLogged();
      handleClose();
    } finally {
      setSubmitting(false);
    }
  };

  const pickPhoto = async (source: "library" | "camera") => {
    const permission =
      source === "camera"
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return;

    const result =
      source === "camera"
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.85,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            quality: 0.85,
          });

    const uri = result.canceled ? null : result.assets?.[0]?.uri ?? null;
    if (!uri) return;
    setPhotoUri(uri);
    setStep("photo");
  };

  const stepTitle =
    step === "pick"
      ? "Log food"
      : step === "search"
        ? "Search"
        : step === "describe"
          ? "Say it"
          : "Photo";

  return (
    <Modal animationType="slide" onRequestClose={handleClose} transparent visible={visible}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={s.flex}
      >
        <Pressable accessibilityLabel="Dismiss" onPress={handleClose} style={s.backdrop}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              s.sheet,
              Platform.OS === "android" ? { paddingBottom: 16 + insets.bottom } : null,
            ]}
          >
            <View style={s.header}>
              {step !== "pick" ? (
                <Pressable
                  accessibilityLabel="Back"
                  hitSlop={8}
                  onPress={() => setStep("pick")}
                  style={s.backBtn}
                >
                  <Ionicons color={c.textMuted} name="chevron-back" size={20} />
                </Pressable>
              ) : (
                <View style={s.backBtn} />
              )}
              <Text accessibilityRole="header" style={s.title}>
                {stepTitle}
              </Text>
              <Pressable accessibilityLabel="Close" hitSlop={8} onPress={handleClose} style={s.backBtn}>
                <Ionicons color={c.textMuted} name="close" size={20} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={s.scrollContent}
            >
              {step === "pick" ? (
                <>
                  {quickFoods.length > 0 ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={s.quickRow}
                    >
                      {quickFoods.slice(0, 8).map((food) => (
                        <Pressable
                          key={food.id}
                          onPress={() => applyFood(food)}
                          style={s.quickChip}
                        >
                          <Text numberOfLines={1} style={s.quickChipText}>
                            {food.name}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : null}

                  <View style={s.optionList}>
                    {LOG_OPTIONS.map((option) => (
                      <Pressable
                        key={option.step}
                        onPress={() => setStep(option.step)}
                        style={({ pressed }) => [
                          s.optionRow,
                          pressed ? s.optionRowPressed : null,
                        ]}
                      >
                        <View style={s.optionIcon}>
                          <Ionicons color={c.primary} name={option.icon} size={18} />
                        </View>
                        <View style={s.optionCopy}>
                          <Text style={s.optionTitle}>{option.title}</Text>
                          <Text style={s.optionSubtitle}>{option.subtitle}</Text>
                        </View>
                        <Ionicons color={c.textMuted} name="chevron-forward" size={16} />
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}

              {step === "search" ? (
                <View style={s.form}>
                  <View style={s.searchWrap}>
                    <Ionicons color={c.textMuted} name="search" size={16} />
                    <TextInput
                      autoFocus
                      onChangeText={setSearchQuery}
                      placeholder="Search or describe a meal"
                      placeholderTextColor={c.textMuted}
                      style={s.searchInput}
                      value={searchQuery}
                    />
                    <Pressable
                      disabled={aiLoading}
                      onPress={() => void parseDescription(searchQuery)}
                      style={s.aiChip}
                    >
                      {aiLoading ? (
                        <ActivityIndicator color={c.primary} size="small" />
                      ) : (
                        <>
                          <Ionicons color={c.primary} name="sparkles" size={14} />
                          <Text style={s.aiChipText}>AI</Text>
                        </>
                      )}
                    </Pressable>
                  </View>

                  {searching ? <ActivityIndicator color={c.primary} size="small" /> : null}
                  {(searchResults.length > 0 ? searchResults : quickFoods)
                    .slice(0, 6)
                    .map((food) => (
                      <Pressable key={`search-${food.id}`} onPress={() => applyFood(food)} style={s.foodResult}>
                        <View style={{ flex: 1 }}>
                          <Text style={s.foodName}>{food.name}</Text>
                          {food.brand ? <Text style={s.foodBrand}>{food.brand}</Text> : null}
                        </View>
                        {food.kcal_per_serving != null ? (
                          <Text style={s.foodCals}>{Math.round(num(food.kcal_per_serving))} cal</Text>
                        ) : null}
                      </Pressable>
                    ))}

                  <TextInput
                    onChangeText={setMealName}
                    placeholder="Meal name"
                    placeholderTextColor={c.textMuted}
                    style={s.input}
                    value={mealName}
                  />
                  <View style={s.macroRow}>
                    <MacroInput label="Cal" onChange={setCalories} styles={s} value={calories} color={c.textMuted} />
                    <MacroInput label="Protein" onChange={setProtein} styles={s} value={protein} color={c.textMuted} />
                    <MacroInput label="Carbs" onChange={setCarbs} styles={s} value={carbs} color={c.textMuted} />
                    <MacroInput label="Fat" onChange={setFat} styles={s} value={fat} color={c.textMuted} />
                  </View>
                  <Pressable
                    disabled={submitting}
                    onPress={() => void submitLog()}
                    style={[s.primaryBtn, submitting ? s.btnDisabled : null]}
                  >
                    {submitting ? (
                      <ActivityIndicator color={isDark ? "#1A0A02" : c.surface} size="small" />
                    ) : (
                      <Text style={s.primaryBtnText}>Add to today</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              {step === "describe" ? (
                <View style={s.form}>
                  <Text style={s.hint}>Tap the mic and say what you ate, or type below.</Text>
                  <Pressable
                    accessibilityLabel={isRecording ? "Stop recording" : "Tap to speak"}
                    accessibilityRole="button"
                    disabled={isTranscribing || aiLoading}
                    onPress={handleSpeechPress}
                    style={({ pressed }) => [
                      s.speechBtn,
                      isRecording ? s.speechBtnActive : null,
                      pressed ? s.speechBtnPressed : null,
                      isTranscribing || aiLoading ? s.btnDisabled : null,
                    ]}
                  >
                    {isTranscribing ? (
                      <ActivityIndicator color={c.primary} size="small" />
                    ) : (
                      <Ionicons
                        color={isRecording ? "#FFFFFF" : c.primary}
                        name={isRecording ? "stop" : "mic"}
                        size={22}
                      />
                    )}
                    <Text
                      style={[
                        s.speechBtnText,
                        isRecording ? s.speechBtnTextActive : null,
                      ]}
                    >
                      {isTranscribing
                        ? "Transcribing…"
                        : isRecording
                          ? "Stop"
                          : "Tap to speak"}
                    </Text>
                  </Pressable>
                  {speechError ? <Text style={s.speechError}>{speechError}</Text> : null}
                  <TextInput
                    ref={describeInputRef}
                    multiline
                    numberOfLines={4}
                    onChangeText={setDescribeText}
                    placeholder="e.g. chicken rice bowl with broccoli"
                    placeholderTextColor={c.textMuted}
                    style={[s.input, s.describeInput]}
                    textAlignVertical="top"
                    value={describeText}
                  />
                  <Pressable
                    disabled={aiLoading || !describeText.trim()}
                    onPress={() => void parseDescription(describeText)}
                    style={[s.primaryBtn, aiLoading || !describeText.trim() ? s.btnDisabled : null]}
                  >
                    {aiLoading ? (
                      <ActivityIndicator color={isDark ? "#1A0A02" : c.surface} size="small" />
                    ) : (
                      <Text style={s.primaryBtnText}>Estimate & review</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}

              {step === "photo" ? (
                <View style={s.form}>
                  {photoUri ? (
                    <Image source={{ uri: photoUri }} style={s.photoPreview} resizeMode="cover" />
                  ) : null}
                  <View style={s.photoActions}>
                    <Pressable onPress={() => void pickPhoto("camera")} style={s.photoActionBtn}>
                      <Ionicons color={c.primary} name="camera-outline" size={18} />
                      <Text style={s.photoActionText}>Camera</Text>
                    </Pressable>
                    <Pressable onPress={() => void pickPhoto("library")} style={s.photoActionBtn}>
                      <Ionicons color={c.primary} name="images-outline" size={18} />
                      <Text style={s.photoActionText}>Library</Text>
                    </Pressable>
                  </View>
                  <Text style={s.hint}>Describe what's in the photo so we can estimate macros.</Text>
                  <TextInput
                    multiline
                    numberOfLines={3}
                    onChangeText={setDescribeText}
                    placeholder="What's on the plate?"
                    placeholderTextColor={c.textMuted}
                    style={[s.input, s.describeInput]}
                    textAlignVertical="top"
                    value={describeText}
                  />
                  <Pressable
                    disabled={aiLoading || !describeText.trim()}
                    onPress={() => void parseDescription(describeText)}
                    style={[s.primaryBtn, aiLoading || !describeText.trim() ? s.btnDisabled : null]}
                  >
                    {aiLoading ? (
                      <ActivityIndicator color={isDark ? "#1A0A02" : c.surface} size="small" />
                    ) : (
                      <Text style={s.primaryBtnText}>Estimate & review</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function MacroInput({
  label,
  value,
  onChange,
  styles,
  color,
}: {
  label: string;
  value: string;
  onChange: (t: string) => void;
  styles: ReturnType<typeof createStyles>;
  color: string;
}) {
  return (
    <View style={styles.macroCell}>
      <Text style={styles.macroLabel}>{label}</Text>
      <TextInput
        keyboardType="numeric"
        onChangeText={onChange}
        placeholder="0"
        placeholderTextColor={color}
        style={styles.macroInput}
        value={value}
      />
    </View>
  );
}

const createStyles = (mode: ThemeMode) => {
  const theme = getTheme(mode);
  const c = theme.colors;
  const isDark = mode === "dark";
  return StyleSheet.create({
    flex: { flex: 1 },
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: theme.colors.overlay,
    },
    sheet: {
      maxHeight: "88%",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      backgroundColor: c.surface,
      paddingTop: 16,
      paddingHorizontal: 20,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 12,
    },
    backBtn: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      flex: 1,
      textAlign: "center",
      fontFamily: F.bold,
      fontSize: 18,
      color: c.textPrimary,
      letterSpacing: -0.3,
    },
    scrollContent: {
      paddingBottom: 24,
      gap: 12,
    },
    quickRow: { gap: 8, paddingBottom: 4 },
    quickChip: {
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: c.surfaceMuted,
      maxWidth: 160,
    },
    quickChipText: { fontFamily: F.semiBold, fontSize: 12, color: c.textPrimary },
    optionList: { gap: 8 },
    optionRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 14,
      backgroundColor: c.surfaceMuted,
    },
    optionRowPressed: { opacity: 0.85 },
    optionIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: isDark ? "rgba(255, 111, 34, 0.14)" : "rgba(71, 88, 240, 0.1)",
    },
    optionCopy: { flex: 1, gap: 2 },
    optionTitle: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    optionSubtitle: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    form: { gap: 10 },
    hint: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textSecondary },
    speechBtn: {
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      minHeight: 52,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: isDark ? "rgba(255, 111, 34, 0.14)" : "rgba(71, 88, 240, 0.1)",
      borderWidth: 1,
      borderColor: isDark ? "rgba(255, 111, 34, 0.28)" : "rgba(71, 88, 240, 0.18)",
    },
    speechBtnActive: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    speechBtnPressed: { opacity: 0.88 },
    speechBtnText: {
      fontFamily: F.bold,
      fontSize: 15,
      color: c.primary,
    },
    speechBtnTextActive: {
      color: isDark ? "#1A0A02" : c.surface,
    },
    speechError: {
      color: c.error,
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 16,
    },
    searchWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 12,
      paddingHorizontal: 10,
      minHeight: 44,
      backgroundColor: c.surfaceMuted,
    },
    searchInput: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      color: c.textPrimary,
      paddingVertical: 8,
    },
    aiChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor: isDark ? "rgba(255,111,34,0.14)" : "rgba(71,88,240,0.1)",
    },
    aiChipText: { fontFamily: F.bold, fontSize: 11, color: c.primary },
    foodResult: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.borderSoft,
    },
    foodName: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    foodBrand: { fontFamily: F.medium, fontSize: 11, color: c.textMuted },
    foodCals: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },
    input: {
      borderRadius: 12,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontFamily: F.medium,
      fontSize: 14,
    },
    describeInput: { minHeight: 96 },
    macroRow: { flexDirection: "row", gap: 8 },
    macroCell: { flex: 1, gap: 4 },
    macroLabel: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    macroInput: {
      borderRadius: 10,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      paddingHorizontal: 8,
      paddingVertical: 8,
      fontFamily: F.bold,
      fontSize: 14,
      textAlign: "center",
    },
    primaryBtn: {
      alignItems: "center",
      justifyContent: "center",
      height: 48,
      borderRadius: COACHING_PAGE.btnRadius,
      backgroundColor: c.primary,
    },
    primaryBtnText: {
      fontFamily: F.bold,
      fontSize: 14,
      color: isDark ? "#1A0A02" : c.surface,
    },
    btnDisabled: { opacity: 0.5 },
    photoPreview: {
      width: "100%",
      height: 160,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
    },
    photoActions: { flexDirection: "row", gap: 8 },
    photoActionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderRadius: 12,
      paddingVertical: 11,
      backgroundColor: c.surfaceMuted,
    },
    photoActionText: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
  });
};
