import {
  useEffect,
  useMemo,
  useState } from "react";
import {
  ActivityIndicator,
  Image,
  type ImageSourcePropType,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text, TextInput } from "../components/LocalizedText";
import { Ionicons } from "@expo/vector-icons";

import { MeasurementUnitsToggle } from "../components/MeasurementUnitsToggle";
import { InstagramLookupPreview } from "../components/InstagramLookupPreview";
import { StatField, StepScaffold } from "../components/v2migration/StepScaffold";
import { useInstagramLookup } from "../hooks/useInstagramLookup";
import { checkUsername } from "../lib/api";
import {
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
import {
  buildMergedOnboardingPayload,
  computeMissingV2Steps,
} from "../lib/v2Migration";
import { getTheme, type ThemeMode } from "../theme";
import type { SaveOnboardingRequest, UserProfile } from "../types";

type StepKey = "welcome" | "username" | "birthday" | "measurements" | "instagram";

const COACH_LOGO = require("../../assets/coach.png") as ImageSourcePropType;

interface V2MigrationScreenProps {
  accessToken?: string | null;
  onComplete: () => void;
  onSaveInstagram: (
    handle: string,
    instagramStatus?: "none" | "valid" | "invalid" | "unavailable",
  ) => Promise<void>;
  onSaveProfile: (payload: SaveOnboardingRequest) => Promise<void>;
  onSaveUsername: (username: string) => Promise<void>;
  onUnitSystemChange: (system: MeasurementUnitSystem) => void;
  profile: UserProfile;
  themeMode?: ThemeMode;
  unitSystem: MeasurementUnitSystem;
}

function buildStepList(profile: UserProfile): StepKey[] {
  const missing = computeMissingV2Steps(profile);
  const steps: StepKey[] = ["welcome"];
  if (missing.username) {
    steps.push("username");
  }
  if (missing.birthday) {
    steps.push("birthday");
  }
  // Weight / height is always re-confirmed.
  steps.push("measurements");
  if (missing.instagram) {
    steps.push("instagram");
  }
  return steps;
}

export function V2MigrationScreen({
  accessToken,
  onComplete,
  onSaveInstagram,
  onSaveProfile,
  onSaveUsername,
  onUnitSystemChange,
  profile,
  themeMode = "dark",
  unitSystem,
}: V2MigrationScreenProps) {
  // Captured once: saving fields mid-flow refreshes `profile` but must not
  // reshape the wizard underneath the user.
  const [steps] = useState<StepKey[]>(() => buildStepList(profile));
  const [index, setIndex] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [birthDateIso, setBirthDateIso] = useState<string | null>(
    profile.onboarding?.birth_date ?? null,
  );

  const total = steps.length;
  const current = index + 1;
  const stepKey = steps[index];

  const goNext = () => {
    setError(null);
    if (index >= steps.length - 1) {
      onComplete();
      return;
    }
    setIndex((value) => value + 1);
  };

  const runSave = async (save: () => Promise<void>) => {
    setIsSubmitting(true);
    setError(null);
    try {
      await save();
      setIsSubmitting(false);
      goNext();
    } catch (caught) {
      setIsSubmitting(false);
      setError(
        caught instanceof Error
          ? caught.message
          : "Something went wrong. Please try again.",
      );
    }
  };

  const handleSaveMeasurements = (input: {
    heightInches: number;
    weightLbs: number;
  }) => {
    const iso = birthDateIso ?? profile.onboarding?.birth_date ?? null;
    if (!iso) {
      setError("Please add your birthday before continuing.");
      return;
    }
    const payload = buildMergedOnboardingPayload(profile, {
      birthDateIso: iso,
      heightInches: input.heightInches,
      weightLbs: input.weightLbs,
    });
    if (!payload) {
      setError("We couldn't update your profile. Please try again.");
      return;
    }
    void runSave(() => onSaveProfile(payload));
  };

  const common = { current, total, themeMode, error, isSubmitting } as const;

  if (stepKey === "welcome") {
    return <WelcomeStep {...common} onPrimary={goNext} />;
  }
  if (stepKey === "username") {
    return (
      <UsernameStep
        {...common}
        accessToken={accessToken}
        onSubmit={(username) => void runSave(() => onSaveUsername(username))}
      />
    );
  }
  if (stepKey === "birthday") {
    return (
      <BirthdayStep
        {...common}
        initialIso={profile.onboarding?.birth_date ?? null}
        onSubmit={(iso) => {
          setBirthDateIso(iso);
          goNext();
        }}
      />
    );
  }
  if (stepKey === "measurements") {
    return (
      <MeasurementsStep
        {...common}
        initialHeightInches={profile.onboarding?.height_inches ?? null}
        initialWeightLbs={profile.onboarding?.weight_lbs ?? null}
        onSubmit={handleSaveMeasurements}
        onUnitSystemChange={onUnitSystemChange}
        unitSystem={unitSystem}
      />
    );
  }
  return (
    <InstagramStep
      {...common}
      accessToken={accessToken}
      onSkip={goNext}
      onSubmit={(handle, instagramStatus) =>
        void runSave(() => onSaveInstagram(handle, instagramStatus))
      }
    />
  );
}

interface StepCommon {
  current: number;
  error?: string | null;
  isSubmitting?: boolean;
  themeMode?: ThemeMode;
  total: number;
}

/* ---------------------------------------------------------------- Welcome */

const V2_FEATURES: {
  desc: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  image?: ImageSourcePropType;
  title: string;
}[] = [
  {
    desc: "See which muscles are ready to train.",
    icon: "pulse-outline",
    title: "Recovery Map",
  },
  {
    desc: "Form cues and guidance while you train.",
    image: COACH_LOGO,
    title: "Enhanced Coach",
  },
  {
    desc: "Faster logging for weight, reps, and rest.",
    icon: "barbell-outline",
    title: "New Workout Logging",
  },
  {
    desc: "Smarter defaults from your history.",
    icon: "sparkles-outline",
    title: "Smart Tracking",
  },
  {
    desc: "Track PRs, body weight, and strength.",
    icon: "bar-chart-outline",
    title: "Charted Progress",
  },
  {
    desc: "Build your own multi-week programs.",
    icon: "construct-outline",
    title: "Build Programs",
  },
];

function WelcomeStep({
  current,
  error,
  isSubmitting,
  onPrimary,
  themeMode = "dark",
  total,
}: StepCommon & { onPrimary: () => void }) {
  const theme = getTheme(themeMode);
  const styles = createLocalStyles(theme);
  const { height: windowHeight } = useWindowDimensions();
  return (
    <StepScaffold
      cardStyle={[styles.welcomeCard, { minHeight: windowHeight * 0.72 }]}
      contentContainerStyle={styles.welcomeContent}
      current={current}
      error={error}
      eyebrow="What's new"
      headerStyle={styles.welcomeHeader}
      isSubmitting={isSubmitting}
      onPrimary={onPrimary}
      primaryLabel="Update my profile"
      subtitle="What's new in v2. Then refresh your profile."
      subtitleStyle={styles.welcomeSubtitle}
      themeMode={themeMode}
      title="Welcome to Fitfo v2"
      titleStyle={styles.welcomeTitle}
      total={total}
    >
      <View style={styles.welcomeBody}>
        <View style={styles.featureList}>
          {V2_FEATURES.map((feature) => (
            <View key={feature.title} style={styles.featureRow}>
              <View style={styles.featureBullet}>
                {feature.image ? (
                  <Image
                    accessibilityIgnoresInvertColors
                    resizeMode="contain"
                    source={feature.image}
                    style={[styles.featureImage, { tintColor: theme.colors.primary }]}
                  />
                ) : (
                  <Ionicons color={theme.colors.primary} name={feature.icon} size={18} />
                )}
              </View>
              <View style={styles.featureCopy}>
                <Text style={styles.featureTitle}>{feature.title}</Text>
                <Text style={styles.featureDesc}>{feature.desc}</Text>
              </View>
            </View>
          ))}
        </View>
        <Text style={styles.note}>
          Suggest features anytime from Profile.
        </Text>
      </View>
    </StepScaffold>
  );
}

/* --------------------------------------------------------------- Username */

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;
const AVAILABILITY_DEBOUNCE_MS = 350;

function normalizeUsernameInput(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
}

function getUsernameHint(
  username: string,
  isFormatValid: boolean,
  availability: "checking" | "available" | "taken" | "error" | null,
): string {
  if (!username) {
    return "Use 3-20 letters, numbers, or underscores.";
  }
  if (username.length < 3) {
    return "Username is too short.";
  }
  if (username.length > 20) {
    return "Username is too long.";
  }
  if (username.startsWith("_") || username.endsWith("_")) {
    return "Do not start or end with an underscore.";
  }
  if (!isFormatValid) {
    return "Only letters, numbers, and underscores are allowed.";
  }
  if (availability === "checking") {
    return "Checking availability…";
  }
  if (availability === "taken") {
    return "Already taken. Pick a different handle.";
  }
  if (availability === "error") {
    return "Couldn't verify right now. We'll confirm on submit.";
  }
  if (availability === "available") {
    return "Available.";
  }
  return "Looks good.";
}

function UsernameStep({
  accessToken,
  current,
  error,
  isSubmitting,
  onSubmit,
  themeMode = "dark",
  total,
}: StepCommon & {
  accessToken?: string | null;
  onSubmit: (username: string) => void;
}) {
  const theme = getTheme(themeMode);
  const styles = createLocalStyles(theme);
  const [username, setUsername] = useState("");
  const [availability, setAvailability] = useState<
    "checking" | "available" | "taken" | "error" | null
  >(null);

  const clean = useMemo(() => normalizeUsernameInput(username), [username]);
  const isFormatValid = USERNAME_RE.test(clean);
  const canSubmit = isFormatValid && availability !== "taken";
  const hint = getUsernameHint(clean, isFormatValid, availability);

  useEffect(() => {
    if (!isFormatValid || !accessToken) {
      setAvailability(null);
      return;
    }
    setAvailability("checking");
    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const response = await checkUsername(accessToken, clean);
        if (!cancelled) {
          setAvailability(response.available ? "available" : "taken");
        }
      } catch {
        if (!cancelled) {
          setAvailability("error");
        }
      }
    }, AVAILABILITY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [accessToken, clean, isFormatValid]);

  return (
    <StepScaffold
      current={current}
      error={error}
      icon="at-outline"
      isSubmitting={isSubmitting}
      onPrimary={() => canSubmit && onSubmit(clean)}
      primaryDisabled={!canSubmit}
      subtitle="This handle is unique to you. Nobody else can take it once it's saved."
      themeMode={themeMode}
      title="Claim your username"
      total={total}
    >
      <View style={styles.inputShell}>
        <Text style={styles.atSign}>@</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSubmitting}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          onChangeText={(value) => setUsername(normalizeUsernameInput(value))}
          placeholder="fitfo_lifter"
          placeholderTextColor={theme.colors.textMuted}
          style={styles.input}
          value={username}
        />
        {availability === "checking" ? (
          <ActivityIndicator color={theme.colors.primary} size="small" />
        ) : availability === "available" ? (
          <Ionicons color={theme.colors.success} name="checkmark-circle" size={22} />
        ) : availability === "taken" ? (
          <Ionicons color={theme.colors.error} name="close-circle" size={22} />
        ) : null}
      </View>
      <Text
        style={[
          styles.hint,
          availability === "available" && styles.hintValid,
          availability === "taken" && styles.hintError,
        ]}
      >
        {hint}
      </Text>
    </StepScaffold>
  );
}

/* --------------------------------------------------------------- Birthday */

function parseIsoParts(iso: string | null): {
  day: string;
  month: string;
  year: string;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!match) {
    return { day: "", month: "", year: "" };
  }
  return {
    day: String(Number(match[3])),
    month: String(Number(match[2])),
    year: match[1],
  };
}

function BirthdayStep({
  current,
  error,
  initialIso,
  isSubmitting,
  onSubmit,
  themeMode = "dark",
  total,
}: StepCommon & {
  initialIso: string | null;
  onSubmit: (iso: string) => void;
}) {
  const theme = getTheme(themeMode);
  const styles = createLocalStyles(theme);
  const initial = useMemo(() => parseIsoParts(initialIso), [initialIso]);
  const [month, setMonth] = useState(initial.month);
  const [day, setDay] = useState(initial.day);
  const [year, setYear] = useState(initial.year);

  const age = computeAgeFromBirthDate(Number(year), Number(month), Number(day));
  const isValid = age != null && age >= 13 && age <= 100;

  return (
    <StepScaffold
      current={current}
      error={error}
      icon="gift-outline"
      isSubmitting={isSubmitting}
      onPrimary={() => {
        if (isValid) {
          onSubmit(formatBirthDateIso(Number(year), Number(month), Number(day)));
        }
      }}
      primaryDisabled={!isValid}
      subtitle="We use this for age-based recovery and training defaults."
      themeMode={themeMode}
      title="When's your birthday?"
      total={total}
    >
      <View style={styles.fieldRow}>
        <StatField
          label="Month"
          onChange={setMonth}
          placeholder="MM"
          themeMode={themeMode}
          value={month}
        />
        <StatField
          label="Day"
          onChange={setDay}
          placeholder="DD"
          themeMode={themeMode}
          value={day}
        />
        <StatField
          label="Year"
          onChange={setYear}
          placeholder="YYYY"
          themeMode={themeMode}
          value={year}
        />
      </View>
      <Text style={[styles.hint, isValid && styles.hintValid]}>
        {isValid ? `You're ${age} years old.` : "Enter a valid date of birth."}
      </Text>
    </StepScaffold>
  );
}

/* ----------------------------------------------------------- Measurements */

const DEFAULT_WEIGHT_LBS = 160;
const DEFAULT_HEIGHT_INCHES = 68;

function MeasurementsStep({
  current,
  error,
  initialHeightInches,
  initialWeightLbs,
  isSubmitting,
  onSubmit,
  onUnitSystemChange,
  themeMode = "dark",
  total,
  unitSystem,
}: StepCommon & {
  initialHeightInches: number | null;
  initialWeightLbs: number | null;
  onSubmit: (input: { heightInches: number; weightLbs: number }) => void;
  onUnitSystemChange: (system: MeasurementUnitSystem) => void;
  unitSystem: MeasurementUnitSystem;
}) {
  const theme = getTheme(themeMode);
  const styles = createLocalStyles(theme);

  const seedWeightLbs =
    initialWeightLbs && initialWeightLbs > 0 ? initialWeightLbs : DEFAULT_WEIGHT_LBS;
  const seedHeightInches =
    initialHeightInches && initialHeightInches > 0
      ? initialHeightInches
      : DEFAULT_HEIGHT_INCHES;
  const seedFeetInches = totalInchesToFeetInches(seedHeightInches);

  const [weightLbs, setWeightLbs] = useState(
    formatMetricNumber(seedWeightLbs, 1),
  );
  const [weightKg, setWeightKg] = useState(
    formatMetricNumber(lbsToKg(seedWeightLbs), 1),
  );
  const [heightFeet, setHeightFeet] = useState(String(seedFeetInches.feet));
  const [heightInches, setHeightInches] = useState(String(seedFeetInches.inches));
  const [heightCm, setHeightCm] = useState(
    formatMetricNumber(inchesToCm(seedHeightInches), 0),
  );

  const isMetric = unitSystem === "metric";
  const parsedWeight = isMetric
    ? kgToLbs(Number.parseFloat(weightKg))
    : Number.parseFloat(weightLbs);
  const rawHeightInches = isMetric
    ? cmToInches(Number.parseFloat(heightCm))
    : feetInchesToTotalInches(
        Number.parseInt(heightFeet, 10) || 0,
        Number.parseInt(heightInches, 10) || 0,
      );
  const totalHeight = Number.isFinite(rawHeightInches)
    ? Math.round(rawHeightInches)
    : 0;
  const hasValidWeight = Number.isFinite(parsedWeight) && parsedWeight > 0;
  const hasValidHeight = totalHeight >= 36 && totalHeight <= 96;
  const canSubmit = hasValidWeight && hasValidHeight;

  return (
    <StepScaffold
      current={current}
      error={error}
      icon="body-outline"
      isSubmitting={isSubmitting}
      onPrimary={() => {
        if (canSubmit) {
          onSubmit({ heightInches: totalHeight, weightLbs: parsedWeight });
        }
      }}
      primaryDisabled={!canSubmit}
      subtitle="Confirm your current stats so recovery and progress stay accurate. Switch units if you prefer kg / meters."
      themeMode={themeMode}
      title="Your weight & height"
      total={total}
    >
      <MeasurementUnitsToggle
        onChange={onUnitSystemChange}
        themeMode={themeMode}
        unitSystem={unitSystem}
      />
      {isMetric ? (
        <>
          <View style={styles.fieldRow}>
            <StatField
              decimal
              label="Weight"
              onChange={setWeightKg}
              suffix="kg"
              themeMode={themeMode}
              value={weightKg}
            />
          </View>
          <View style={styles.fieldRow}>
            <StatField
              label="Height"
              onChange={setHeightCm}
              suffix="cm"
              themeMode={themeMode}
              value={heightCm}
            />
          </View>
        </>
      ) : (
        <>
          <View style={styles.fieldRow}>
            <StatField
              decimal
              label="Weight"
              onChange={setWeightLbs}
              suffix="lb"
              themeMode={themeMode}
              value={weightLbs}
            />
          </View>
          <View style={styles.fieldRow}>
            <StatField
              label="Feet"
              onChange={setHeightFeet}
              suffix="ft"
              themeMode={themeMode}
              value={heightFeet}
            />
            <StatField
              label="Inches"
              onChange={setHeightInches}
              suffix="in"
              themeMode={themeMode}
              value={heightInches}
            />
          </View>
        </>
      )}
    </StepScaffold>
  );
}

/* -------------------------------------------------------------- Instagram */

function InstagramStep({
  accessToken,
  current,
  error,
  isSubmitting,
  onSkip,
  onSubmit,
  themeMode = "dark",
  total,
}: StepCommon & {
  accessToken?: string | null;
  onSkip: () => void;
  onSubmit: (handle: string, instagramStatus?: InstagramProfileStatus) => void;
}) {
  const theme = getTheme(themeMode);
  const styles = createLocalStyles(theme);
  const [handle, setHandle] = useState("");

  const { cleanHandle, formatValid, preview, loading } = useInstagramLookup(
    accessToken,
    handle,
  );
  const canContinue =
    formatValid &&
    !loading &&
    !isSubmitting &&
    (preview?.status === "valid" || preview?.status === "unavailable");
  const instagramStatus: InstagramProfileStatus | undefined =
    preview?.status === "valid"
      ? "valid"
      : preview?.status === "unavailable"
        ? "unavailable"
        : undefined;

  return (
    <StepScaffold
      current={current}
      error={error}
      icon="logo-instagram"
      isSubmitting={isSubmitting}
      onPrimary={() => canContinue && onSubmit(cleanHandle, instagramStatus)}
      onSkip={onSkip}
      primaryDisabled={!canContinue}
      primaryLabel={preview?.status === "valid" ? "Use this Instagram" : "Continue"}
      subtitle="Optional. We'll check that the account exists — this does not verify ownership."
      themeMode={themeMode}
      title="Add your Instagram?"
      total={total}
    >
      <View style={styles.inputShell}>
        <Text style={styles.atSign}>@</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSubmitting}
          keyboardAppearance={theme.mode === "dark" ? "dark" : "light"}
          onChangeText={(value) => setHandle(normalizeInstagramInput(value))}
          placeholder="yourhandle"
          placeholderTextColor={theme.colors.textMuted}
          style={styles.input}
          textAlignVertical="center"
          value={handle}
        />
      </View>
      <Text style={[styles.hint, formatValid && styles.hintValid]}>
        {handle && !formatValid
          ? "Cannot start or end with a period."
          : "Letters, numbers, periods, and underscores only."}
      </Text>
      {formatValid ? (
        <InstagramLookupPreview
          loading={loading}
          preview={preview}
          themeMode={themeMode}
        />
      ) : null}
    </StepScaffold>
  );
}

/* ------------------------------------------------------------------ Styles */

const createLocalStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    welcomeContent: {
      flexGrow: 1,
      justifyContent: "flex-start",
      paddingVertical: 8,
    },
    welcomeCard: {
      flex: 1,
      gap: 12,
    },
    welcomeHeader: {
      gap: 4,
    },
    welcomeTitle: {
      lineHeight: 32,
    },
    welcomeSubtitle: {
      lineHeight: 20,
      marginBottom: 28,
    },
    welcomeBody: {
      flex: 1,
      justifyContent: "space-between",
      gap: 24,
      marginTop: -4,
    },
    featureList: {
      gap: 18,
    },
    featureRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 14,
      paddingVertical: 2,
    },
    featureBullet: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.surfaceMuted,
    },
    featureImage: {
      width: 21,
      height: 21,
    },
    featureCopy: {
      flex: 1,
      minWidth: 0,
      gap: 5,
      paddingTop: 2,
    },
    featureTitle: {
      color: theme.colors.textPrimary,
      fontSize: 15,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    featureDesc: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    note: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 19,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
      paddingTop: 4,
    },
    inputShell: {
      minHeight: 58,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 16,
      gap: 6,
    },
    atSign: {
      color: theme.colors.textMuted,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    input: {
      flex: 1,
      minWidth: 0,
      color: theme.colors.textPrimary,
      fontSize: 19,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      paddingVertical: 12,
    },
    fieldRow: {
      flexDirection: "row",
      gap: 12,
    },
    hint: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "600",
    },
    hintValid: {
      color: theme.colors.success,
    },
    hintError: {
      color: theme.colors.error,
    },
  });
