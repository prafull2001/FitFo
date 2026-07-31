import {
  useCallback,
  useEffect,
  useMemo,
  useState } from "react";
import {
  ActivityIndicator,
  Alert,
  InputAccessoryView,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { EquipmentSelector } from "../components/EquipmentSelector";
import { InstagramLookupPreview } from "../components/InstagramLookupPreview";
import { ProfileAvatarCircle } from "../components/ProfileAvatarCircle";
import { useInstagramLookup } from "../hooks/useInstagramLookup";
import { useScreenTopInset } from "../lib/appInsets";
import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  formatEquipmentSummary,
  normalizeEquipmentList,
  type EquipmentToken,
} from "../lib/equipment";
import {
  getInstagramHint,
  INSTAGRAM_HANDLE_RE,
  normalizeInstagramInput,
  type InstagramProfileStatus,
} from "../lib/instagramLookup";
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
import { getTheme, type ThemeMode } from "../theme";
import type {
  ExperienceLevel,
  OnboardingGoal,
  OnboardingSex,
  SaveOnboardingRequest,
  TrainingSplit,
  UserOnboarding,
  UserProfile,
} from "../types";

type FitnessProfileField =
  | "birthday"
  | "body"
  | "trainingDays"
  | "goals"
  | "equipment"
  | "instagram"
  | "sex"
  | "experience"
  | "trainingSplit";

type IconName = keyof typeof Ionicons.glyphMap;

interface FitnessProfileScreenProps {
  accessToken: string | null;
  profile: UserProfile;
  onBack: () => void;
  onSave: (payload: SaveOnboardingRequest) => Promise<void>;
  onSaveInstagram: (
    handle: string,
    instagramStatus?: InstagramProfileStatus,
  ) => Promise<void>;
  onManageProfilePhoto?: () => void;
  isProfilePhotoBusy?: boolean;
  onUnitSystemChange?: (system: MeasurementUnitSystem) => void;
  themeMode?: ThemeMode;
  unitSystem?: MeasurementUnitSystem;
}

const DEFAULT_AGE = 22;
const DEFAULT_WEIGHT_LBS = 180;
const DEFAULT_HEIGHT_INCHES = 70;
const STAT_INPUT_ACCESSORY_ID = "fitness-profile-stat-input";
const EDITOR_FOOTER_HEIGHT = 92;
const dayOptions = [3, 4, 5, 6, 7] as const;

const goalOptions: Array<{
  icon: IconName;
  label: string;
  value: OnboardingGoal;
}> = [
  { icon: "barbell-outline", label: "Build strength", value: "get_stronger" },
  { icon: "body-outline", label: "Gain muscle", value: "build_muscle" },
  { icon: "flame-outline", label: "Lose body fat", value: "lose_fat" },
  { icon: "walk-outline", label: "Improve cardio", value: "improve_cardio" },
  {
    icon: "trophy-outline",
    label: "Hybrid athlete training",
    value: "athletic_performance",
  },
  { icon: "checkmark-circle-outline", label: "Stay consistent", value: "stay_active" },
];

const sexOptions: Array<{
  label: string;
  sub: string;
  value: OnboardingSex;
}> = [
  { label: "Male", sub: "He / him", value: "male" },
  { label: "Female", sub: "She / her", value: "female" },
  { label: "Prefer not to say", sub: "Keep this private", value: "prefer_not_to_say" },
];

const experienceOptions: Array<{
  label: string;
  sub: string;
  value: ExperienceLevel;
}> = [
  { label: "Beginner", sub: "Building fundamentals", value: "beginner" },
  { label: "Intermediate", sub: "Training consistently", value: "intermediate" },
  { label: "Advanced", sub: "Experienced lifter", value: "advanced" },
];

const trainingSplitOptions: Array<{
  label: string;
  sub: string;
  value: TrainingSplit;
}> = [
  { label: "Push / Pull / Legs", sub: "Push, pull, legs rotation", value: "ppl" },
  { label: "Upper / Lower", sub: "Upper and lower body days", value: "upper_lower" },
  { label: "Bro split", sub: "One main muscle focus per day", value: "bro_split" },
  { label: "Full body", sub: "Total body sessions", value: "full_body" },
  { label: "5/3/1", sub: "Strength progression blocks", value: "five_three_one" },
  { label: "Arnold split", sub: "Chest/back, shoulders/arms, legs", value: "arnold_split" },
  { label: "Custom", sub: "Use your own training notes", value: "custom" },
];

const MAX_TRAINING_SPLITS = 3;

function normalizeTrainingSplits(
  splits: TrainingSplit[] | null | undefined,
  fallback: TrainingSplit,
): TrainingSplit[] {
  const valid = new Set(trainingSplitOptions.map((option) => option.value));
  const out: TrainingSplit[] = [];
  for (const split of splits ?? []) {
    if (valid.has(split) && !out.includes(split)) {
      out.push(split);
    }
  }
  if (!out.length && valid.has(fallback)) {
    return [fallback];
  }
  if (!out.length) {
    return ["ppl"];
  }
  if (out.includes("custom") && out.length > 1) {
    return ["custom"];
  }
  return out.slice(0, MAX_TRAINING_SPLITS);
}

function formatTrainingSplitsLabel(splits: TrainingSplit[]): string {
  if (!splits.length) {
    return "—";
  }
  return splits
    .map((split) => labelForValue(trainingSplitOptions, split))
    .filter(Boolean)
    .join(" + ");
}

function toggleTrainingSplit(current: TrainingSplit[], value: TrainingSplit): TrainingSplit[] {
  if (value === "custom") {
    return current.includes("custom") ? [] : ["custom"];
  }
  const withoutCustom = current.filter((split) => split !== "custom");
  if (withoutCustom.includes(value)) {
    const next = withoutCustom.filter((split) => split !== value);
    return next.length ? next : [value];
  }
  return [...withoutCustom, value].slice(0, MAX_TRAINING_SPLITS);
}

const monthLabels = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function clampDays(value: number | null | undefined): number {
  if (!Number.isFinite(value)) {
    return 4;
  }
  return Math.min(7, Math.max(3, Math.round(value ?? 4)));
}

function parseBirthDate(value: string | null | undefined):
  | { age: number; day: number; iso: string; month: number; year: number }
  | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) {
    return null;
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const age = computeAgeFromBirthDate(year, month, day);
  if (age == null) {
    return null;
  }
  return {
    age,
    day,
    iso: formatBirthDateIso(year, month, day),
    month,
    year,
  };
}

function buildPayloadFromOnboarding(onboarding: UserOnboarding | null): SaveOnboardingRequest {
  if (!onboarding) {
    return {
      age: DEFAULT_AGE,
      birth_date: null,
      custom_split_notes: null,
      days_per_week: 4,
      experience_level: "intermediate",
      goals: ["build_muscle"],
      height_inches: DEFAULT_HEIGHT_INCHES,
      measurement_unit: "imperial",
      sex: "prefer_not_to_say",
      training_split: "ppl",
      training_splits: ["ppl"],
      weight_lbs: DEFAULT_WEIGHT_LBS,
      available_equipment: [...DEFAULT_AVAILABLE_EQUIPMENT],
    };
  }

  const parsedBirth = parseBirthDate(onboarding.birth_date);
  return {
    age: parsedBirth?.age ?? onboarding.age,
    birth_date: parsedBirth?.iso ?? onboarding.birth_date ?? null,
    custom_split_notes: onboarding.custom_split_notes ?? null,
    days_per_week: clampDays(onboarding.days_per_week),
    experience_level: onboarding.experience_level ?? "intermediate",
    goals: onboarding.goals?.length ? [...onboarding.goals] : ["build_muscle"],
    height_inches: onboarding.height_inches,
    measurement_unit:
      onboarding.measurement_unit === "metric" ||
      onboarding.measurement_unit === "imperial"
        ? onboarding.measurement_unit
        : "imperial",
    sex: onboarding.sex ?? "prefer_not_to_say",
    training_split: onboarding.training_split ?? "ppl",
    training_splits: normalizeTrainingSplits(
      onboarding.training_splits,
      onboarding.training_split ?? "ppl",
    ),
    weight_lbs: onboarding.weight_lbs,
    available_equipment:
      normalizeEquipmentList(onboarding.available_equipment).length > 0
        ? normalizeEquipmentList(onboarding.available_equipment)
        : [...DEFAULT_AVAILABLE_EQUIPMENT],
  };
}

function birthPartsFromPayload(payload: SaveOnboardingRequest) {
  const parsed = parseBirthDate(payload.birth_date);
  if (!parsed) {
    return { day: "", month: "", year: "" };
  }
  return {
    day: String(parsed.day),
    month: String(parsed.month),
    year: String(parsed.year),
  };
}

function bodyPartsFromPayload(payload: SaveOnboardingRequest) {
  const totalInches = Math.round(payload.height_inches);
  const { feet, inches } = totalInchesToFeetInches(totalInches);
  return {
    heightCm: formatMetricNumber(inchesToCm(totalInches), 0),
    heightFeet: String(feet),
    heightInches: String(inches),
    weightKg: formatMetricNumber(lbsToKg(payload.weight_lbs), 1),
    weightLbs: formatMetricNumber(payload.weight_lbs, 1),
  };
}

function labelForValue<T extends string>(
  options: ReadonlyArray<{ label: string; value: T }>,
  value: T,
): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function formatBirthday(payload: SaveOnboardingRequest): string {
  const parsed = parseBirthDate(payload.birth_date);
  if (parsed) {
    return `${monthLabels[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
  }
  return `Age ${payload.age}`;
}

function formatHeight(payload: SaveOnboardingRequest, unitSystem: MeasurementUnitSystem): string {
  if (unitSystem === "metric") {
    return `${formatMetricNumber(inchesToCm(payload.height_inches), 0)} cm`;
  }
  const { feet, inches } = totalInchesToFeetInches(payload.height_inches);
  return `${feet}' ${inches}"`;
}

function formatWeight(payload: SaveOnboardingRequest, unitSystem: MeasurementUnitSystem): string {
  if (unitSystem === "metric") {
    return `${formatMetricNumber(lbsToKg(payload.weight_lbs), 1)} kg`;
  }
  return `${formatMetricNumber(payload.weight_lbs, 1)} lb`;
}

function formatGoals(values: readonly OnboardingGoal[]): string {
  return values
    .map((value) => labelForValue(goalOptions, value))
    .slice(0, 3)
    .join(", ");
}

function sanitizeInteger(value: string, maxLength: number): string {
  return value.replace(/[^\d]/g, "").slice(0, maxLength);
}

function sanitizeDecimal(value: string): string {
  const cleaned = value.replace(/[^\d.]/g, "");
  const [first, ...rest] = cleaned.split(".");
  return rest.length > 0 ? `${first}.${rest.join("")}` : first;
}

export function FitnessProfileScreen({
  accessToken,
  profile,
  onBack,
  onSave,
  onSaveInstagram,
  onManageProfilePhoto,
  isProfilePhotoBusy = false,
  onUnitSystemChange,
  themeMode = "dark",
  unitSystem = "imperial",
}: FitnessProfileScreenProps) {
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const insets = useSafeAreaInsets();
  const topInset = useScreenTopInset(8);
  const bottomInset = Math.max(insets.bottom, Platform.OS === "ios" ? 10 : 8);
  const avatarInitials = (
    profile.full_name?.trim() ||
    profile.username?.trim() ||
    "Member"
  )
    .split(/\s+/)
    .map((part) => part[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const hasProfilePhoto = Boolean(profile.avatar_url?.trim());
  const basePayload = useMemo(
    () => buildPayloadFromOnboarding(profile.onboarding),
    [profile.onboarding],
  );
  const [editingField, setEditingField] = useState<FitnessProfileField | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const [birthMonth, setBirthMonth] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [localUnitSystem, setLocalUnitSystem] =
    useState<MeasurementUnitSystem>(unitSystem);
  const [weightLbs, setWeightLbs] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [heightFeet, setHeightFeet] = useState("");
  const [heightInches, setHeightInches] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [selectedGoals, setSelectedGoals] = useState<OnboardingGoal[]>([]);
  const [sex, setSex] = useState<OnboardingSex>("prefer_not_to_say");
  const [daysPerWeek, setDaysPerWeek] = useState(4);
  const [experienceLevel, setExperienceLevel] =
    useState<ExperienceLevel>("intermediate");
  const [trainingSplit, setTrainingSplit] = useState<TrainingSplit>("ppl");
  const [trainingSplits, setTrainingSplits] = useState<TrainingSplit[]>(["ppl"]);
  const [customSplitNotes, setCustomSplitNotes] = useState("");
  const [availableEquipment, setAvailableEquipment] = useState<EquipmentToken[]>(
    [...DEFAULT_AVAILABLE_EQUIPMENT],
  );
  const [instagramHandle, setInstagramHandle] = useState(
    profile.instagram_handle ?? "",
  );
  const instagramLookup = useInstagramLookup(
    editingField === "instagram" ? accessToken : null,
    instagramHandle,
  );

  function resetDraftFromPayload(payload: SaveOnboardingRequest) {
    const birthParts = birthPartsFromPayload(payload);
    const bodyParts = bodyPartsFromPayload(payload);
    setBirthMonth(birthParts.month);
    setBirthDay(birthParts.day);
    setBirthYear(birthParts.year);
    setWeightLbs(bodyParts.weightLbs);
    setWeightKg(bodyParts.weightKg);
    setHeightFeet(bodyParts.heightFeet);
    setHeightInches(bodyParts.heightInches);
    setHeightCm(bodyParts.heightCm);
    setSelectedGoals(payload.goals);
    setSex(payload.sex);
    setDaysPerWeek(payload.days_per_week);
    setExperienceLevel(payload.experience_level);
    setTrainingSplit(payload.training_split);
    setTrainingSplits(
      normalizeTrainingSplits(payload.training_splits, payload.training_split),
    );
    setCustomSplitNotes(payload.custom_split_notes ?? "");
    setAvailableEquipment(
      normalizeEquipmentList(payload.available_equipment).length > 0
        ? normalizeEquipmentList(payload.available_equipment)
        : [...DEFAULT_AVAILABLE_EQUIPMENT],
    );
  }

  useEffect(() => {
    resetDraftFromPayload(basePayload);
  }, [basePayload]);

  useEffect(() => {
    setInstagramHandle(profile.instagram_handle ?? "");
  }, [profile.instagram_handle]);

  useEffect(() => {
    setLocalUnitSystem(unitSystem);
  }, [unitSystem]);

  const parsedBirthMonth = Number.parseInt(birthMonth, 10);
  const parsedBirthDay = Number.parseInt(birthDay, 10);
  const parsedBirthYear = Number.parseInt(birthYear, 10);
  const computedAge = computeAgeFromBirthDate(
    parsedBirthYear,
    parsedBirthMonth,
    parsedBirthDay,
  );
  const hasValidBirthDate =
    computedAge != null && computedAge >= 1 && computedAge <= 100;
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
    localUnitSystem === "metric" ? metricHeightInches : imperialHeightInches;
  const totalHeightInches = Number.isFinite(rawHeightInches)
    ? Math.round(rawHeightInches)
    : 0;
  const numericWeight =
    localUnitSystem === "metric" ? kgToLbs(parsedWeightKg) : parsedWeightLbs;
  const hasValidHeight =
    Number.isFinite(totalHeightInches) &&
    totalHeightInches >= 36 &&
    totalHeightInches <= 96;
  const hasValidWeight = Number.isFinite(numericWeight) && numericWeight > 0;
  const cleanInstagramHandle = normalizeInstagramInput(instagramHandle);
  const isInstagramValid = INSTAGRAM_HANDLE_RE.test(cleanInstagramHandle);
  const instagramIsUnchanged =
    cleanInstagramHandle === (profile.instagram_handle ?? "").toLowerCase();

  const currentPayload = useMemo<SaveOnboardingRequest>(() => {
    return {
      age: computedAge ?? basePayload.age,
      birth_date: birthDateIso ?? basePayload.birth_date ?? null,
      custom_split_notes:
        trainingSplits.includes("custom") ? customSplitNotes.trim() || null : null,
      days_per_week: daysPerWeek,
      experience_level: experienceLevel,
      goals: selectedGoals,
      height_inches: hasValidHeight ? totalHeightInches : basePayload.height_inches,
      measurement_unit: localUnitSystem,
      sex,
      training_split: trainingSplits[0] ?? trainingSplit,
      training_splits: trainingSplits,
      weight_lbs: hasValidWeight ? numericWeight : basePayload.weight_lbs,
      available_equipment: availableEquipment,
    };
  }, [
    availableEquipment,
    basePayload,
    birthDateIso,
    computedAge,
    customSplitNotes,
    daysPerWeek,
    experienceLevel,
    hasValidHeight,
    hasValidWeight,
    localUnitSystem,
    numericWeight,
    selectedGoals,
    sex,
    totalHeightInches,
    trainingSplit,
    trainingSplits,
  ]);

  const buildSavePayload = useCallback((): SaveOnboardingRequest => {
    const base = basePayload;
    switch (editingField) {
      case "birthday":
        return {
          ...base,
          age: computedAge ?? base.age,
          birth_date: birthDateIso,
        };
      case "body":
        return {
          ...base,
          height_inches: totalHeightInches,
          measurement_unit: localUnitSystem,
          weight_lbs: numericWeight,
        };
      case "trainingDays":
        return { ...base, days_per_week: daysPerWeek };
      case "goals":
        return { ...base, goals: selectedGoals };
      case "equipment":
        return { ...base, available_equipment: availableEquipment };
      case "sex":
        return { ...base, sex };
      case "experience":
        return { ...base, experience_level: experienceLevel };
      case "trainingSplit":
        return {
          ...base,
          training_split: trainingSplits[0] ?? trainingSplit,
          training_splits: trainingSplits,
          custom_split_notes:
            trainingSplits.includes("custom") ? customSplitNotes.trim() || null : null,
        };
      default:
        return base;
    }
  }, [
    availableEquipment,
    basePayload,
    birthDateIso,
    computedAge,
    customSplitNotes,
    daysPerWeek,
    editingField,
    experienceLevel,
    localUnitSystem,
    numericWeight,
    selectedGoals,
    sex,
    totalHeightInches,
    trainingSplit,
    trainingSplits,
  ]);

  const canSaveCurrentField = useMemo(() => {
    switch (editingField) {
      case "birthday":
        return hasValidBirthDate;
      case "body":
        return hasValidHeight && hasValidWeight;
      case "trainingDays":
        return dayOptions.includes(daysPerWeek as (typeof dayOptions)[number]);
      case "goals":
        return selectedGoals.length > 0;
      case "equipment":
        return availableEquipment.length > 0;
      case "instagram":
        return (
          isInstagramValid &&
          !instagramIsUnchanged &&
          (instagramLookup.preview?.status === "valid" ||
            instagramLookup.preview?.status === "unavailable") &&
          !instagramLookup.loading
        );
      case "sex":
      case "experience":
        return true;
      case "trainingSplit":
        return (
          trainingSplits.includes("custom")
            ? customSplitNotes.trim().length > 0
            : trainingSplits.length > 0
        );
      default:
        return false;
    }
  }, [
    daysPerWeek,
    editingField,
    hasValidBirthDate,
    hasValidHeight,
    hasValidWeight,
    instagramIsUnchanged,
    isInstagramValid,
    instagramLookup.loading,
    instagramLookup.preview?.status,
    availableEquipment.length,
    selectedGoals.length,
    customSplitNotes,
    trainingSplit,
    trainingSplits,
  ]);

  const updateUnitSystem = (next: MeasurementUnitSystem) => {
    if (next === localUnitSystem) {
      return;
    }

    if (next === "metric") {
      const lbs = Number.parseFloat(weightLbs);
      const feet = Number.parseInt(heightFeet, 10) || 0;
      const inches = Number.parseInt(heightInches, 10) || 0;
      const totalInches = feetInchesToTotalInches(feet, inches);
      if (Number.isFinite(lbs) && lbs > 0) {
        setWeightKg(formatMetricNumber(lbsToKg(lbs), 1));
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

    setLocalUnitSystem(next);
    onUnitSystemChange?.(next);
  };

  const toggleGoal = (goal: OnboardingGoal) => {
    setSelectedGoals((current) =>
      current.includes(goal)
        ? current.filter((value) => value !== goal)
        : [...current, goal],
    );
  };

  const openEditor = (field: FitnessProfileField) => {
    setSaveNotice(null);
    setEditingField(field);
  };

  useEffect(() => {
    if (!editingField) {
      setKeyboardHeight(0);
      return;
    }

    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [editingField]);

  const closeEditor = () => {
    resetDraftFromPayload(basePayload);
    setInstagramHandle(profile.instagram_handle ?? "");
    setEditingField(null);
  };

  const handleSave = async () => {
    if (!editingField || !canSaveCurrentField || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      if (editingField === "instagram") {
        const instagramStatus: InstagramProfileStatus | undefined =
          instagramLookup.preview?.status === "valid"
            ? "valid"
            : instagramLookup.preview?.status === "unavailable"
              ? "unavailable"
              : undefined;
        await onSaveInstagram(cleanInstagramHandle, instagramStatus);
      } else {
        await onSave(buildSavePayload());
      }
      setSaveNotice(`${getFieldLabel(editingField)} saved`);
      setEditingField(null);
    } catch (error) {
      Alert.alert(
        "Could not update fitness profile",
        error instanceof Error ? error.message : "Something went wrong. Try again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (editingField) {
    return (
      <View style={styles.container}>
        <View style={styles.editorRoot}>
          <ScrollView
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
            contentContainerStyle={[
              styles.editorContent,
              { paddingTop: topInset },
              {
                paddingBottom:
                  EDITOR_FOOTER_HEIGHT + keyboardHeight + bottomInset + 16,
              },
            ]}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.editorScroll}
          >
            <View style={styles.header}>
              <Pressable
                hitSlop={10}
                onPress={closeEditor}
                style={styles.iconButton}
              >
                <Ionicons
                  color={theme.colors.textPrimary}
                  name="chevron-back"
                  size={23}
                />
              </Pressable>
              <Text style={styles.headerTitle}>Fitness profile</Text>
              <View style={styles.iconButton} />
            </View>

            <View style={styles.editorIntro}>
              <Text style={styles.eyebrow}>FITFO PROFILE</Text>
              <Text style={styles.editorTitle}>{getFieldTitle(editingField)}</Text>
              <Text style={styles.editorSubtitle}>
                {getFieldSubtitle(editingField)}
              </Text>
            </View>

            {renderEditorBody(editingField)}
          </ScrollView>

          <View
            style={[
              styles.footer,
              {
                bottom: keyboardHeight,
                paddingBottom: 20 + (keyboardHeight === 0 ? bottomInset : 0),
              },
            ]}
          >
            <Pressable
              disabled={!canSaveCurrentField || isSaving}
              onPress={() => {
                void handleSave();
              }}
              style={({ pressed }) => [
                styles.saveButton,
                pressed && canSaveCurrentField && !isSaving
                  ? styles.saveButtonPressed
                  : null,
                !canSaveCurrentField || isSaving ? styles.saveButtonDisabled : null,
              ]}
            >
              {isSaving ? (
                <ActivityIndicator color={theme.colors.surface} />
              ) : (
                <>
                  <Ionicons
                    color={theme.colors.surface}
                    name="checkmark"
                    size={22}
                  />
                  <Text style={styles.saveButtonText}>Save</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>

        {Platform.OS === "ios" ? (
          <InputAccessoryView nativeID={STAT_INPUT_ACCESSORY_ID}>
            <View style={styles.inputAccessory}>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => Keyboard.dismiss()}
                style={({ pressed }) => [
                  styles.inputAccessoryButton,
                  pressed ? styles.inputAccessoryButtonPressed : null,
                ]}
              >
                <Text style={styles.inputAccessoryButtonText}>Done</Text>
              </Pressable>
            </View>
          </InputAccessoryView>
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        { paddingTop: topInset, paddingBottom: 36 + bottomInset },
      ]}
      showsVerticalScrollIndicator={false}
      style={styles.container}
    >
      <View style={styles.pageHeader}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={styles.pageBackButton}
        >
          <Ionicons color={theme.colors.textPrimary} name="chevron-back" size={22} />
        </Pressable>
        <Text style={styles.pageTitle}>Fitness profile</Text>
        <View style={styles.pageHeaderSpacer} />
      </View>

      {saveNotice ? (
        <View style={styles.savedPill}>
          <Ionicons color={theme.colors.success} name="checkmark-circle" size={15} />
          <Text style={styles.savedPillText}>{saveNotice}</Text>
        </View>
      ) : null}

      {onManageProfilePhoto ? (
        <View style={styles.avatarSection}>
          <View style={styles.avatarShell}>
            <Pressable
              accessibilityHint={
                hasProfilePhoto
                  ? "Choose a photo from your library or camera."
                  : "Add a profile photo from your library or camera."
              }
              accessibilityLabel="Profile photo"
              accessibilityRole="button"
              disabled={isProfilePhotoBusy}
              hitSlop={8}
              onPress={onManageProfilePhoto}
              style={({ pressed }) => [
                styles.avatar,
                pressed ? styles.avatarPressed : null,
                isProfilePhotoBusy ? styles.avatarMuted : null,
              ]}
            >
              <ProfileAvatarCircle
                diameter={88}
                fallbackInitials={avatarInitials || "F"}
                initialsBackgroundColor={theme.colors.surfaceMuted}
                initialsColor={theme.colors.textPrimary}
                revision={profile.updated_at}
                uri={profile.avatar_url}
              />
              {isProfilePhotoBusy ? (
                <View style={styles.avatarBusyOverlay}>
                  <ActivityIndicator color={theme.colors.surface} />
                </View>
              ) : null}
            </Pressable>
            {!isProfilePhotoBusy ? (
              <View pointerEvents="none" style={styles.avatarEditBadge}>
                <Ionicons color={theme.colors.surface} name="camera" size={13} />
              </View>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={isProfilePhotoBusy}
            onPress={onManageProfilePhoto}
          >
            <Text style={styles.avatarActionLabel}>
              {hasProfilePhoto ? "Change photo" : "Add photo"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.listGroup}>
        <ProfileFieldRow
          label="Birthday"
          onPress={() => openEditor("birthday")}
          styles={styles}
          theme={theme}
          value={formatBirthday(currentPayload)}
        />
        <ProfileFieldRow
          label="Height and weight"
          onPress={() => openEditor("body")}
          styles={styles}
          theme={theme}
          value={`${formatHeight(currentPayload, localUnitSystem)} / ${formatWeight(
            currentPayload,
            localUnitSystem,
          )}`}
        />
        <ProfileFieldRow
          label="Training days"
          onPress={() => openEditor("trainingDays")}
          styles={styles}
          theme={theme}
          value={`${currentPayload.days_per_week} days/week`}
        />
        <ProfileFieldRow
          label="Goals"
          onPress={() => openEditor("goals")}
          styles={styles}
          theme={theme}
          value={formatGoals(currentPayload.goals)}
        />
        <ProfileFieldRow
          label="Equipment"
          onPress={() => openEditor("equipment")}
          styles={styles}
          theme={theme}
          value={formatEquipmentSummary(availableEquipment)}
        />
        <ProfileFieldRow
          label="Instagram"
          onPress={() => openEditor("instagram")}
          styles={styles}
          theme={theme}
          value={profile.instagram_handle ? `@${profile.instagram_handle}` : "Add handle"}
        />
        <ProfileFieldRow
          label="Sex"
          onPress={() => openEditor("sex")}
          styles={styles}
          theme={theme}
          value={labelForValue(sexOptions, currentPayload.sex)}
        />
        <ProfileFieldRow
          label="Experience"
          onPress={() => openEditor("experience")}
          styles={styles}
          theme={theme}
          value={labelForValue(experienceOptions, currentPayload.experience_level)}
        />
        <ProfileFieldRow
          isLast
          label="Training splits"
          onPress={() => openEditor("trainingSplit")}
          styles={styles}
          theme={theme}
          value={
            trainingSplits.includes("custom") && currentPayload.custom_split_notes?.trim()
              ? `Custom · ${currentPayload.custom_split_notes.trim()}`
              : formatTrainingSplitsLabel(
                  normalizeTrainingSplits(
                    currentPayload.training_splits,
                    currentPayload.training_split,
                  ),
                )
          }
        />
      </View>
    </ScrollView>
  );

  function renderEditorBody(field: FitnessProfileField) {
    switch (field) {
      case "birthday":
        return (
          <View style={styles.editorStack}>
            <View style={styles.panel}>
              <Text style={styles.fieldLabel}>Birthday</Text>
              <View style={styles.birthDateRow}>
                <StatInput
                  label="Month"
                  onChange={(value) => setBirthMonth(sanitizeInteger(value, 2))}
                  placeholder="1-12"
                  styles={styles}
                  theme={theme}
                  value={birthMonth}
                />
                <StatInput
                  label="Day"
                  onChange={(value) => setBirthDay(sanitizeInteger(value, 2))}
                  placeholder="1-31"
                  styles={styles}
                  theme={theme}
                  value={birthDay}
                />
                <StatInput
                  label="Year"
                  onChange={(value) => setBirthYear(sanitizeInteger(value, 4))}
                  placeholder={String(new Date().getFullYear() - DEFAULT_AGE)}
                  styles={styles}
                  theme={theme}
                  value={birthYear}
                />
              </View>
            </View>
            <View style={styles.metricPanel}>
              <Text style={styles.metricLabel}>AGE</Text>
              <Text style={styles.metricValue}>
                {hasValidBirthDate ? computedAge : "--"}
              </Text>
            </View>
          </View>
        );
      case "body":
        return (
          <View style={styles.editorStack}>
            <MeasurementUnitsToggle
              onChange={updateUnitSystem}
              styles={styles}
              theme={theme}
              unitSystem={localUnitSystem}
            />
            <View style={styles.panel}>
              {localUnitSystem === "metric" ? (
                <>
                  <View style={styles.singleField}>
                    <StatInput
                      decimal
                      label="Weight"
                      onChange={(value) => setWeightKg(sanitizeDecimal(value))}
                      styles={styles}
                      suffix="kg"
                      theme={theme}
                      value={weightKg}
                    />
                  </View>
                  <View style={styles.singleField}>
                    <StatInput
                      label="Height"
                      onChange={(value) => setHeightCm(sanitizeDecimal(value))}
                      styles={styles}
                      suffix="cm"
                      theme={theme}
                      value={heightCm}
                    />
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.singleField}>
                    <StatInput
                      decimal
                      label="Weight"
                      onChange={(value) => setWeightLbs(sanitizeDecimal(value))}
                      styles={styles}
                      suffix="lb"
                      theme={theme}
                      value={weightLbs}
                    />
                  </View>
                  <View style={styles.birthDateRow}>
                    <StatInput
                      label="Feet"
                      onChange={(value) => setHeightFeet(sanitizeInteger(value, 1))}
                      styles={styles}
                      suffix="ft"
                      theme={theme}
                      value={heightFeet}
                    />
                    <StatInput
                      label="Inches"
                      onChange={(value) => setHeightInches(sanitizeInteger(value, 2))}
                      styles={styles}
                      suffix="in"
                      theme={theme}
                      value={heightInches}
                    />
                  </View>
                </>
              )}
            </View>
          </View>
        );
      case "trainingDays":
        return (
          <View style={styles.dayGrid}>
            {dayOptions.map((option) => {
              const active = daysPerWeek === option;
              return (
                <Pressable
                  key={option}
                  onPress={() => setDaysPerWeek(option)}
                  style={({ pressed }) => [
                    styles.dayButton,
                    active ? styles.dayButtonActive : null,
                    pressed ? styles.dayButtonPressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      active ? styles.dayNumberActive : null,
                    ]}
                  >
                    {option}
                  </Text>
                  <Text
                    style={[styles.dayLabel, active ? styles.dayLabelActive : null]}
                  >
                    DAYS/WEEK
                  </Text>
                </Pressable>
              );
            })}
          </View>
        );
      case "goals":
        return (
          <View style={styles.goalGrid}>
            {goalOptions.map((goal) => {
              const active = selectedGoals.includes(goal.value);
              return (
                <Pressable
                  key={goal.value}
                  onPress={() => toggleGoal(goal.value)}
                  style={({ pressed }) => [
                    styles.goalChip,
                    active ? styles.goalChipActive : null,
                    pressed ? styles.optionPressed : null,
                  ]}
                >
                  <Ionicons
                    color={active ? theme.colors.surface : theme.colors.primary}
                    name={goal.icon}
                    size={18}
                  />
                  <Text
                    style={[
                      styles.goalText,
                      active ? styles.goalTextActive : null,
                    ]}
                  >
                    {goal.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        );
      case "equipment":
        return (
          <EquipmentSelector
            onChange={setAvailableEquipment}
            selected={availableEquipment}
            themeMode={themeMode}
          />
        );
      case "instagram":
        return (
          <View style={styles.editorStack}>
            <View style={styles.panel}>
              <View style={styles.instagramInputShell}>
                <Text style={styles.instagramAt}>@</Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
                  maxLength={30}
                  onChangeText={(value) =>
                    setInstagramHandle(normalizeInstagramInput(value))
                  }
                  placeholder="yourhandle"
                  placeholderTextColor={theme.colors.textMuted}
                  returnKeyType="done"
                  selectionColor={theme.colors.primary}
                  style={styles.instagramInput}
                  textAlignVertical="center"
                  value={instagramHandle}
                />
              </View>
              <Text
                style={[
                  styles.instagramHint,
                  isInstagramValid ? styles.instagramHintValid : null,
                ]}
              >
                {instagramIsUnchanged && isInstagramValid
                  ? "Enter a new handle to save a change."
                  : getInstagramHint(cleanInstagramHandle)}
              </Text>
            </View>
            {isInstagramValid ? (
              <InstagramLookupPreview
                loading={instagramLookup.loading}
                preview={instagramLookup.preview}
                themeMode={themeMode}
              />
            ) : null}
          </View>
        );
      case "sex":
        return (
          <View style={styles.optionList}>
            {sexOptions.map((option) => (
              <OptionRow
                key={option.value}
                active={sex === option.value}
                label={option.label}
                onPress={() => setSex(option.value)}
                styles={styles}
                sub={option.sub}
                theme={theme}
              />
            ))}
          </View>
        );
      case "experience":
        return (
          <View style={styles.optionList}>
            {experienceOptions.map((option) => (
              <OptionRow
                key={option.value}
                active={experienceLevel === option.value}
                label={option.label}
                onPress={() => setExperienceLevel(option.value)}
                styles={styles}
                sub={option.sub}
                theme={theme}
              />
            ))}
          </View>
        );
      case "trainingSplit":
        return (
          <View style={styles.editorStack}>
            <Text style={styles.fieldHint}>
              Pick every split you rotate between, up to {MAX_TRAINING_SPLITS}.
            </Text>
            <View style={styles.optionList}>
              {trainingSplitOptions.map((option) => (
                <OptionRow
                  key={option.value}
                  active={trainingSplits.includes(option.value)}
                  label={option.label}
                  onPress={() => {
                    const next = toggleTrainingSplit(trainingSplits, option.value);
                    setTrainingSplits(next);
                    setTrainingSplit(next[0] ?? "ppl");
                  }}
                  styles={styles}
                  sub={option.sub}
                  theme={theme}
                />
              ))}
            </View>
            {trainingSplits.includes("custom") ? (
              <View style={styles.panel}>
                <Text style={styles.fieldLabel}>Notes</Text>
                <TextInput
                  multiline
                  onChangeText={setCustomSplitNotes}
                  placeholder="e.g. Push Mon, Pull Wed, Legs Fri"
                  placeholderTextColor={theme.colors.textMuted}
                  selectionColor={theme.colors.primary}
                  style={styles.notesInput}
                  value={customSplitNotes}
                />
                {customSplitNotes.trim().length === 0 ? (
                  <Text style={styles.fieldHint}>
                    Add a short description so we can save your custom split.
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      default:
        return null;
    }
  }
}

function getFieldLabel(field: FitnessProfileField): string {
  switch (field) {
    case "birthday":
      return "Birthday";
    case "body":
      return "Height and weight";
    case "trainingDays":
      return "Training days";
    case "goals":
      return "Goals";
    case "equipment":
      return "Equipment";
    case "instagram":
      return "Instagram";
    case "sex":
      return "Sex";
    case "experience":
      return "Experience";
    case "trainingSplit":
      return "Training split";
  }
}

function getFieldTitle(field: FitnessProfileField): string {
  switch (field) {
    case "birthday":
      return "When's your birthday?";
    case "body":
      return "Height and weight";
    case "trainingDays":
      return "How many days can you train?";
    case "goals":
      return "What drives you?";
    case "equipment":
      return "What equipment do you have?";
    case "instagram":
      return "Instagram handle";
    case "sex":
      return "What's your sex?";
    case "experience":
      return "Training experience";
    case "trainingSplit":
      return "Which splits do you rotate?";
  }
}

function getFieldSubtitle(field: FitnessProfileField): string {
  switch (field) {
    case "birthday":
      return "Used for age-based defaults.";
    case "body":
      return "Used for progress charts and workout defaults.";
    case "trainingDays":
      return "Choose the weekly frequency Fitfo should plan around.";
    case "goals":
      return "Pick all that fit your current training.";
    case "equipment":
      return "We'll tailor programs and suggestions to what you can actually use.";
    case "instagram":
      return "Connect your handle for profile personalization and future social features.";
    case "sex":
      return "Used for creator-style previews and personalization.";
    case "experience":
      return "Sets the default intensity for future programs.";
    case "trainingSplit":
      return "Pick every split you cycle through, e.g. Arnold + Upper/Lower.";
  }
}

interface ProfileFieldRowProps {
  isLast?: boolean;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  value: string;
}

function ProfileFieldRow({
  isLast = false,
  label,
  onPress,
  styles,
  theme,
  value,
}: ProfileFieldRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.infoRow,
        !isLast ? styles.infoRowDivider : null,
        pressed ? styles.infoRowPressed : null,
      ]}
    >
      <Text style={styles.infoLabel}>{label}</Text>
      <View style={styles.infoValueRow}>
        <Text numberOfLines={1} style={styles.infoValue}>
          {value}
        </Text>
        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={16} />
      </View>
    </Pressable>
  );
}

interface OptionRowProps {
  active: boolean;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  sub: string;
  theme: ReturnType<typeof getTheme>;
}

function OptionRow({ active, label, onPress, styles, sub, theme }: OptionRowProps) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.optionRow,
        active ? styles.optionRowActive : null,
        pressed ? styles.optionPressed : null,
      ]}
    >
      <View style={[styles.radio, active ? styles.radioActive : null]}>
        {active ? <View style={styles.radioDot} /> : null}
      </View>
      <View style={styles.optionCopy}>
        <Text style={[styles.optionTitle, active ? styles.optionTitleActive : null]}>
          {label}
        </Text>
        <Text style={styles.optionSub}>{sub}</Text>
      </View>
      {active ? (
        <Ionicons color={theme.colors.primary} name="checkmark-circle" size={22} />
      ) : null}
    </Pressable>
  );
}

interface StatInputProps {
  decimal?: boolean;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  styles: ReturnType<typeof createStyles>;
  suffix?: string;
  theme: ReturnType<typeof getTheme>;
  value: string;
}

function StatInput({
  decimal = false,
  label,
  onChange,
  placeholder,
  styles,
  suffix,
  theme,
  value,
}: StatInputProps) {
  return (
    <View style={styles.statInputWrap}>
      <Text style={styles.statLabel}>{label}</Text>
      <View style={styles.statInputShell}>
        <TextInput
          inputAccessoryViewID={
            Platform.OS === "ios" ? STAT_INPUT_ACCESSORY_ID : undefined
          }
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          keyboardType={decimal ? "decimal-pad" : "number-pad"}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={theme.colors.textMuted}
          returnKeyType="done"
          selectionColor={theme.colors.primary}
          style={styles.statInput}
          value={value}
        />
        {suffix ? <Text style={styles.statSuffix}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

interface MeasurementUnitsToggleProps {
  onChange: (system: MeasurementUnitSystem) => void;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
  unitSystem: MeasurementUnitSystem;
}

function MeasurementUnitsToggle({
  onChange,
  styles,
  theme,
  unitSystem,
}: MeasurementUnitsToggleProps) {
  return (
    <View style={styles.unitToggle}>
      {(["imperial", "metric"] as const).map((system) => {
        const active = unitSystem === system;
        return (
          <Pressable
            key={system}
            onPress={() => onChange(system)}
            style={[styles.unitButton, active ? styles.unitButtonActive : null]}
          >
            <Text
              style={[
                styles.unitButtonText,
                active ? styles.unitButtonTextActive : null,
              ]}
            >
              {system === "imperial" ? "lb / ft" : "kg / cm"}
            </Text>
            {active ? (
              <Ionicons color={theme.colors.surface} name="checkmark" size={14} />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    content: {
      gap: 16,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    editorRoot: {
      flex: 1,
    },
    editorScroll: {
      flex: 1,
    },
    editorContent: {
      paddingHorizontal: 20,
      gap: 24,
    },
    pageHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 44,
    },
    pageBackButton: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      marginLeft: -8,
      width: 44,
    },
    pageTitle: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 17,
      fontWeight: "700",
      letterSpacing: -0.3,
      textAlign: "center",
    },
    pageHeaderSpacer: {
      width: 44,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 38,
    },
    iconButton: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
    },
    headerTitle: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    eyebrow: {
      color: theme.colors.primary,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1.1,
      textTransform: "uppercase",
    },
    savedPill: {
      alignSelf: "flex-start",
      alignItems: "center",
      backgroundColor: theme.colors.successSoft,
      borderRadius: 999,
      flexDirection: "row",
      gap: 6,
      minHeight: 28,
      paddingHorizontal: 10,
    },
    savedPillText: {
      color: theme.colors.success,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    avatarSection: {
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
    },
    avatarShell: {
      width: 88,
      height: 88,
      position: "relative",
    },
    avatar: {
      width: 88,
      height: 88,
      borderRadius: 44,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.borderSoft,
    },
    avatarPressed: {
      opacity: 0.9,
      transform: [{ scale: 0.98 }],
    },
    avatarMuted: {
      opacity: 0.82,
    },
    avatarBusyOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.38)",
      borderRadius: 999,
    },
    avatarEditBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      borderWidth: 2,
      borderColor: theme.colors.background,
    },
    avatarActionLabel: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "700",
    },
    listGroup: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      borderRadius: 16,
      borderWidth: 1,
      overflow: "hidden",
    },
    infoRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    infoRowDivider: {
      borderBottomColor: theme.colors.borderSoft,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    infoRowPressed: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    infoLabel: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
    },
    infoValueRow: {
      alignItems: "center",
      flexDirection: "row",
      flexShrink: 1,
      gap: 4,
      justifyContent: "flex-end",
      maxWidth: "52%",
    },
    infoValue: {
      color: theme.colors.textSecondary,
      flexShrink: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 14,
      fontWeight: "500",
      textAlign: "right",
    },
    editorIntro: {
      gap: 10,
    },
    editorTitle: {
      color: theme.colors.textPrimary,
      fontSize: 38,
      lineHeight: 43,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    editorSubtitle: {
      color: theme.colors.textSecondary,
      fontSize: 17,
      lineHeight: 25,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    editorStack: {
      gap: 16,
    },
    panel: {
      borderRadius: 24,
      padding: 18,
      gap: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.mode === "dark" ? theme.colors.borderSoft : "transparent",
      ...theme.shadows.softCard,
    },
    fieldLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    fieldHint: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Regular",
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    birthDateRow: {
      flexDirection: "row",
      gap: 10,
    },
    singleField: {
      maxWidth: 220,
    },
    statInputWrap: {
      flex: 1,
      minWidth: 0,
      gap: 8,
    },
    statLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statInputShell: {
      minHeight: 58,
      borderRadius: 18,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      gap: 8,
    },
    statInput: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 23,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      paddingVertical: 8,
      minWidth: 0,
    },
    statSuffix: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textTransform: "uppercase",
    },
    metricPanel: {
      minHeight: 116,
      borderRadius: 24,
      padding: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    metricLabel: {
      color: theme.colors.textMuted,
      fontSize: 12,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      letterSpacing: 1,
    },
    metricValue: {
      marginTop: 3,
      color: theme.colors.textPrimary,
      fontSize: 38,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    unitToggle: {
      flexDirection: "row",
      padding: 4,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      gap: 4,
    },
    unitButton: {
      flex: 1,
      minHeight: 42,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 6,
    },
    unitButtonActive: {
      backgroundColor: theme.colors.primary,
    },
    unitButtonText: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
      textTransform: "uppercase",
    },
    unitButtonTextActive: {
      color: theme.colors.surface,
    },
    dayGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 14,
    },
    dayButton: {
      width: "47%",
      minHeight: 124,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surface,
      borderWidth: 1.5,
      borderColor: theme.colors.borderSoft,
      gap: 8,
      ...theme.shadows.softCard,
    },
    dayButtonActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    dayButtonPressed: {
      opacity: 0.86,
      transform: [{ scale: 0.98 }],
    },
    dayNumber: {
      color: theme.colors.textPrimary,
      fontSize: 46,
      lineHeight: 50,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
    },
    dayNumberActive: {
      color: theme.colors.surface,
    },
    dayLabel: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    dayLabelActive: {
      color: theme.colors.surface,
    },
    goalGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
    },
    goalChip: {
      minHeight: 56,
      maxWidth: "100%",
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    goalChipActive: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    goalText: {
      flexShrink: 1,
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    goalTextActive: {
      color: theme.colors.surface,
    },
    optionList: {
      gap: 12,
    },
    optionRow: {
      minHeight: 76,
      borderRadius: 22,
      paddingHorizontal: 16,
      paddingVertical: 14,
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    optionRowActive: {
      borderColor: theme.colors.primary,
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 111, 34, 0.13)" : "rgba(71, 88, 240, 0.1)",
    },
    optionPressed: {
      opacity: 0.84,
      transform: [{ scale: 0.99 }],
    },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: theme.colors.border,
      alignItems: "center",
      justifyContent: "center",
    },
    radioActive: {
      borderColor: theme.colors.primary,
    },
    radioDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: theme.colors.primary,
    },
    optionCopy: {
      flex: 1,
      gap: 3,
    },
    optionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
    optionTitleActive: {
      color: theme.colors.primary,
    },
    optionSub: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    notesInput: {
      minHeight: 112,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 21,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      textAlignVertical: "top",
    },
    instagramInputShell: {
      minHeight: 58,
      borderRadius: 18,
      paddingHorizontal: 15,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    instagramAt: {
      color: theme.colors.textMuted,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    instagramInput: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      paddingVertical: 12,
    },
    instagramHint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    instagramHintValid: {
      color: theme.colors.success,
    },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: 20,
      paddingTop: 14,
      paddingBottom: 20,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "rgba(8, 8, 8, 0.94)" : "rgba(243, 246, 255, 0.94)",
    },
    inputAccessory: {
      alignItems: "flex-end",
      backgroundColor:
        theme.mode === "dark" ? "rgba(18, 18, 18, 0.98)" : theme.colors.surface,
      borderTopColor: theme.colors.borderSoft,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    inputAccessoryButton: {
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    inputAccessoryButtonPressed: {
      opacity: 0.7,
    },
    inputAccessoryButtonText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 16,
      fontWeight: "700",
    },
    saveButton: {
      minHeight: 58,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
      backgroundColor: theme.colors.primary,
      ...theme.shadows.primary,
    },
    saveButtonPressed: {
      opacity: 0.86,
      transform: [{ scale: 0.99 }],
    },
    saveButtonDisabled: {
      opacity: 0.45,
    },
    saveButtonText: {
      color: theme.colors.surface,
      fontSize: 17,
      fontFamily: "Satoshi-Bold",
      fontWeight: "900",
    },
  });
