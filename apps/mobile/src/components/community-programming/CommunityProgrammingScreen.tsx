import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";

import { Text } from "../LocalizedText";
import {
  ApiError,
  assignCommunityProgram,
  changeCommunityProgrammingSchedule,
  getCommunityChangeRequestStatus,
  getCommunityNextWorkout,
  getCommunityProgrammingCurrent,
  saveCommunityProgrammingIntake,
  submitCommunityChangeRequest,
  submitCommunityProgrammingCheckIn,
} from "../../lib/api";
import {
  COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT,
  COMMUNITY_WEEKDAYS,
  communityEquipmentLabel,
  communityGoalLabel,
  communityProgrammingErrorMessage,
  communityWeekdayLabel,
  type CommunityCheckInInput,
  type CommunityChangeRequestPhoto,
  type CommunityChangeRequestStatus,
  type CommunityEquipment,
  type CommunityExperience,
  type CommunityGoal,
  type CommunityNextWorkoutResponse,
  type CommunityPerformance,
  type CommunityProgram,
  type CommunityProgrammingIntake,
  type CommunityRecovery,
  type CommunityWeekday,
} from "../../lib/communityProgramming";
import {
  MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS,
  pickCommunityChangeRequestPhotos,
} from "../../lib/pickCommunityChangeRequestPhotos";
import {
  captureCommunityProgrammingError,
  trackCommunityIntakeStarted,
  trackCommunityWorkoutStarted,
} from "../../lib/communityProgrammingAnalytics";
import { F } from "../../lib/fonts";
import { hapticLightTap } from "../../lib/haptics";
import { getTheme, type ThemeMode } from "../../theme";

type ViewName =
  | "loading"
  | "unavailable"
  | "intake"
  | "review"
  | "assigned"
  | "overview"
  | "day"
  | "checkin"
  | "schedule"
  | "change-request"
  | "result";

const PAIN_REGIONS = [
  ["shoulder", "Shoulder"],
  ["elbow", "Elbow"],
  ["wrist", "Wrist"],
  ["lower_back", "Lower back"],
  ["hip", "Hip"],
  ["knee", "Knee"],
  ["ankle", "Ankle"],
  ["other", "Other"],
] as const;

const GOALS: Array<[CommunityGoal, string]> = [
  ["build_muscle", "Build muscle"],
  ["lose_fat", "Lose fat"],
  ["get_stronger", "Get stronger"],
  ["general_fitness", "Improve general fitness"],
];

const EQUIPMENT: Array<[CommunityEquipment, string]> = [
  ["full_gym", "Full gym"],
  ["dumbbells_bench", "Dumbbells and a bench"],
  ["bodyweight_bands", "Bodyweight and resistance bands"],
];

const DEFAULT_DAYS: Record<number, CommunityWeekday[]> = {
  2: ["tuesday", "saturday"],
  3: ["monday", "wednesday", "friday"],
  4: ["monday", "tuesday", "thursday", "saturday"],
  5: ["monday", "tuesday", "wednesday", "friday", "saturday"],
  6: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
};

const intakeQuestionLabel = (question: number) =>
  `Question ${question} of ${COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT}`;

type CommunityProgramAdjustmentItem = CommunityProgram["recent_adjustments"][number];

function adjustmentPresentation(adjustment: CommunityProgramAdjustmentItem): {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
} {
  const type = adjustment.adjustment_type.toLowerCase();
  const reason = adjustment.reason_code.toLowerCase();
  if (
    type.includes("split") ||
    type.includes("schedule") ||
    reason.includes("schedule")
  ) {
    return { icon: "calendar-outline", label: "Schedule" };
  }
  if (type.includes("deload") || reason.includes("deload") || reason.includes("recovery")) {
    return { icon: "leaf-outline", label: "Recovery" };
  }
  if (
    type.includes("substitution") ||
    type.includes("disabled") ||
    reason.includes("pain")
  ) {
    return { icon: "swap-horizontal-outline", label: "Exercise" };
  }
  if (type.includes("weight") || type.includes("rep") || type.includes("hold")) {
    return { icon: "trending-up-outline", label: "Progression" };
  }
  return { icon: "sparkles-outline", label: "Update" };
}

function formatAdjustmentWhen(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return null;
}

interface Props {
  accessToken: string;
  active?: boolean;
  themeMode?: ThemeMode;
  onProgramReady?: () => void;
  onStartWorkout: (workout: CommunityNextWorkoutResponse) => void;
}

export function CommunityProgrammingScreen({
  accessToken,
  active = true,
  themeMode = "dark",
  onProgramReady,
  onStartWorkout,
}: Props) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [view, setView] = useState<ViewName>("loading");
  const [intakeStep, setIntakeStep] = useState(0);
  const [program, setProgram] = useState<CommunityProgram | null>(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intakeTracked = useRef(false);

  const [trainingDays, setTrainingDays] = useState(4);
  const [preferredDays, setPreferredDays] = useState<CommunityWeekday[]>(
    DEFAULT_DAYS[4],
  );
  const [goal, setGoal] = useState<CommunityGoal>("build_muscle");
  const [experience, setExperience] =
    useState<CommunityExperience>("experienced");
  const [equipment, setEquipment] =
    useState<CommunityEquipment>("full_gym");
  const [hasRestrictions, setHasRestrictions] = useState(false);
  const [painRegions, setPainRegions] = useState<string[]>([]);
  const [restrictionNotes, setRestrictionNotes] = useState("");

  const [resultTitle, setResultTitle] = useState("Your program was updated");
  const [resultMessages, setResultMessages] = useState<string[]>([]);

  const [checkWorkouts, setCheckWorkouts] = useState(0);
  const [checkPerformance, setCheckPerformance] =
    useState<CommunityPerformance>("same");
  const [checkRecovery, setCheckRecovery] =
    useState<CommunityRecovery>("average");
  const [checkPain, setCheckPain] = useState(false);
  const [checkPainRegion, setCheckPainRegion] = useState("shoulder");
  const [checkPainExerciseId, setCheckPainExerciseId] = useState<string | null>(
    null,
  );
  const [checkPainNote, setCheckPainNote] = useState("");
  const [sameDays, setSameDays] = useState(true);
  const [requestedDays, setRequestedDays] = useState(4);
  const [requestedPreferredDays, setRequestedPreferredDays] = useState<
    CommunityWeekday[]
  >(DEFAULT_DAYS[4]);
  const [changeMessage, setChangeMessage] = useState("");
  const [changePhotos, setChangePhotos] = useState<
    CommunityChangeRequestPhoto[]
  >([]);
  const [changeRequestStatus, setChangeRequestStatus] =
    useState<CommunityChangeRequestStatus | null>(null);

  const applyIntake = useCallback((intake: CommunityProgrammingIntake) => {
    setTrainingDays(intake.training_days_per_week);
    setPreferredDays(intake.preferred_training_days);
    setGoal(intake.goal);
    setExperience(intake.experience_level);
    setEquipment(intake.equipment_level);
    setHasRestrictions(intake.has_movement_restrictions);
    setPainRegions(intake.pain_regions);
    setRestrictionNotes(intake.restriction_notes ?? "");
  }, []);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setError(null);
    try {
      const current = await getCommunityProgrammingCurrent(accessToken);
      if (current.intake) applyIntake(current.intake);
      if (current.program) {
        setProgram(current.program);
        setView("overview");
        onProgramReady?.();
      } else if (current.intake) {
        setView("review");
      } else {
        setView("intake");
      }
    } catch (loadError) {
      captureCommunityProgrammingError("load_current", loadError);
      if (loadError instanceof ApiError && loadError.status === 403) {
        setError(
          "Community programming is no longer active for this membership. Your saved workout history is preserved.",
        );
        setView("unavailable");
        return;
      }
      setError(
        loadError instanceof Error
          ? loadError.message
          : "We couldn't load programming right now.",
      );
      setView("intake");
    }
  }, [accessToken, applyIntake, onProgramReady]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  useEffect(() => {
    if (view !== "intake" || intakeTracked.current) return;
    intakeTracked.current = true;
    trackCommunityIntakeStarted();
  }, [view]);

  const intake: CommunityProgrammingIntake = useMemo(
    () => ({
      training_days_per_week: trainingDays,
      preferred_training_days: preferredDays,
      goal,
      experience_level: experience,
      equipment_level: equipment,
      has_movement_restrictions: hasRestrictions,
      pain_regions: hasRestrictions ? painRegions : [],
      restriction_notes:
        hasRestrictions && restrictionNotes.trim()
          ? restrictionNotes.trim()
          : null,
    }),
    [
      equipment,
      experience,
      goal,
      hasRestrictions,
      painRegions,
      preferredDays,
      restrictionNotes,
      trainingDays,
    ],
  );

  const changeTrainingDays = (days: number) => {
    hapticLightTap();
    setTrainingDays(days);
    setPreferredDays(DEFAULT_DAYS[days]);
  };

  const togglePreferredDay = (
    day: CommunityWeekday,
    days: number,
    value: CommunityWeekday[],
    setter: (next: CommunityWeekday[]) => void,
  ) => {
    if (value.includes(day)) {
      setter(value.filter((selected) => selected !== day));
      return;
    }
    if (value.length >= days) return;
    setter(
      [...value, day].sort(
        (left, right) =>
          COMMUNITY_WEEKDAYS.indexOf(left) -
          COMMUNITY_WEEKDAYS.indexOf(right),
      ),
    );
  };

  const nextIntakeStep = () => {
    setError(null);
    if (intakeStep === 1 && preferredDays.length !== trainingDays) {
      setError(
        `You selected a ${trainingDays}-day program. Choose ${trainingDays} training days.`,
      );
      return;
    }
    if (
      intakeStep === COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT - 1 &&
      hasRestrictions &&
      painRegions.length === 0
    ) {
      setError("Choose the area that is bothering you.");
      return;
    }
    if (intakeStep === COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT - 1) {
      setView("review");
      return;
    }
    setIntakeStep((step) => step + 1);
  };

  const createProgram = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveCommunityProgrammingIntake(accessToken, intake);
      const assigned = await assignCommunityProgram(accessToken);
      setProgram(assigned.program);
      setView("assigned");
      onProgramReady?.();
    } catch (createError) {
      captureCommunityProgrammingError("assign_program", createError);
      setError(
        communityProgrammingErrorMessage(
          createError,
          "We couldn't create your program right now. Try again in a moment.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const openWorkout = async () => {
    if (!program) return;
    setBusy(true);
    setError(null);
    try {
      const next = await getCommunityNextWorkout(accessToken);
      trackCommunityWorkoutStarted({
        program_id: next.program_id,
        workout_id: next.workout_id,
        day_index: next.workout.day_index,
        split_code: program.split_code,
        exercise_count: next.workout.exercises.filter(
          (exercise) => !exercise.disabled,
        ).length,
        deload_active: next.deload_active,
      });
      onStartWorkout(next);
    } catch (workoutError) {
      captureCommunityProgrammingError("open_workout", workoutError);
      setError(
        workoutError instanceof Error
          ? workoutError.message
          : "We couldn't open the next workout.",
      );
    } finally {
      setBusy(false);
    }
  };

  const submitCheckIn = async () => {
    if (!program) return;
    if (checkPain && !checkPainExerciseId) {
      setError("Choose the exercise that caused discomfort.");
      return;
    }
    if (
      !sameDays &&
      requestedPreferredDays.length !== requestedDays
    ) {
      setError(
        `You selected a ${requestedDays}-day program. Choose ${requestedDays} training days.`,
      );
      return;
    }
    const payload: CommunityCheckInInput = {
      workouts_completed: checkWorkouts,
      performance_trend: checkPerformance,
      recovery_rating: checkRecovery,
      joint_pain_reported: checkPain,
      pain_regions: checkPain ? [checkPainRegion] : [],
      painful_exercise_ids:
        checkPain && checkPainExerciseId ? [checkPainExerciseId] : [],
      pain_note: checkPainNote.trim() || null,
      can_train_same_days: sameDays,
      requested_training_days: sameDays ? null : requestedDays,
      preferred_training_days: sameDays ? null : requestedPreferredDays,
    };
    setBusy(true);
    setError(null);
    try {
      const result = await submitCommunityProgrammingCheckIn(
        accessToken,
        payload,
      );
      setProgram(result.program);
      setResultTitle("Check-in complete");
      setResultMessages(
        result.actions?.map((action) => action.explanation) ??
          [result.explanation ?? "Your program will stay the same."],
      );
      setView("result");
    } catch (checkInError) {
      captureCommunityProgrammingError("weekly_checkin", checkInError);
      setError(
        checkInError instanceof Error
          ? checkInError.message
          : "We couldn't save your check-in.",
      );
    } finally {
      setBusy(false);
    }
  };

  const submitSchedule = async () => {
    if (requestedPreferredDays.length !== requestedDays) {
      setError(
        `You selected a ${requestedDays}-day program. Choose ${requestedDays} training days.`,
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await changeCommunityProgrammingSchedule(accessToken, {
        training_days_per_week: requestedDays,
        preferred_training_days: requestedPreferredDays,
      });
      setProgram(result.program);
      setTrainingDays(requestedDays);
      setPreferredDays(requestedPreferredDays);
      setResultTitle("Schedule updated");
      setResultMessages([
        result.explanation ?? "Your workouts were moved to the selected days.",
      ]);
      setView("result");
    } catch (scheduleError) {
      captureCommunityProgrammingError("change_schedule", scheduleError);
      setError(
        scheduleError instanceof Error
          ? scheduleError.message
          : "We couldn't update your schedule.",
      );
    } finally {
      setBusy(false);
    }
  };

  const openChangeRequest = async () => {
    setBusy(true);
    setError(null);
    setView("change-request");
    try {
      setChangeRequestStatus(
        await getCommunityChangeRequestStatus(accessToken),
      );
    } catch (statusError) {
      captureCommunityProgrammingError("change_request_status", statusError);
      setError(
        communityProgrammingErrorMessage(
          statusError,
          "We couldn't check your request status. Try again in a moment.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const addChangePhotos = async () => {
    setError(null);
    try {
      const picked = await pickCommunityChangeRequestPhotos();
      if (!picked?.length) return;
      setChangePhotos((current) =>
        [...current, ...picked].slice(
          0,
          MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS,
        ),
      );
    } catch (photoError) {
      captureCommunityProgrammingError(
        "change_request_photos",
        photoError,
      );
      setError("We couldn't add those pictures. Try different photos.");
    }
  };

  const submitChangeRequest = async () => {
    const message = changeMessage.trim();
    if (message.length < 10) {
      setError("Tell us what you want changed (at least 10 characters).");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await submitCommunityChangeRequest(accessToken, {
        message,
        photos: changePhotos,
      });
      setChangeRequestStatus({
        can_request: false,
        last_submitted_at: result.submitted_at,
        next_available_at: result.next_available_at,
      });
      setChangeMessage("");
      setChangePhotos([]);
      setResultTitle("Change request sent");
      setResultMessages([
        "Support received your message, account information, current program, and any photos you attached.",
        "You can send another request after 24 hours.",
      ]);
      setView("result");
    } catch (submitError) {
      captureCommunityProgrammingError("change_request_submit", submitError);
      setError(
        communityProgrammingErrorMessage(
          submitError,
          "We couldn't send your request right now. Try again in a moment.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const renderIntake = () => {
    const questions = [
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(1)}
          title="How many days can you train most weeks?"
          styles={styles}
        />
        <OptionGrid>
          {[2, 3, 4, 5, 6].map((days) => (
            <Option
              key={days}
              active={trainingDays === days}
              label={`${days} days`}
              onPress={() => changeTrainingDays(days)}
              styles={styles}
            />
          ))}
        </OptionGrid>
      </>,
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(2)}
          title="Which days usually work best?"
          subtitle={`Choose ${trainingDays} training days.`}
          styles={styles}
        />
        <OptionGrid>
          {COMMUNITY_WEEKDAYS.map((day) => (
            <Option
              key={day}
              active={preferredDays.includes(day)}
              label={communityWeekdayLabel(day)}
              onPress={() =>
                togglePreferredDay(
                  day,
                  trainingDays,
                  preferredDays,
                  setPreferredDays,
                )
              }
              styles={styles}
            />
          ))}
        </OptionGrid>
      </>,
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(3)}
          title="What is your main goal?"
          styles={styles}
        />
        <OptionGrid>
          {GOALS.map(([value, label]) => (
            <Option
              key={value}
              active={goal === value}
              label={label}
              onPress={() => setGoal(value)}
              styles={styles}
            />
          ))}
        </OptionGrid>
      </>,
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(4)}
          title="How long have you been training consistently?"
          styles={styles}
        />
        <OptionGrid>
          <Option
            active={experience === "beginner"}
            label="New or returning — less than 1 year"
            onPress={() => setExperience("beginner")}
            styles={styles}
          />
          <Option
            active={experience === "experienced"}
            label="Experienced — 1 year or more"
            onPress={() => setExperience("experienced")}
            styles={styles}
          />
        </OptionGrid>
      </>,
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(5)}
          title="What equipment do you normally have?"
          styles={styles}
        />
        <OptionGrid>
          {EQUIPMENT.map(([value, label]) => (
            <Option
              key={value}
              active={equipment === value}
              label={label}
              onPress={() => setEquipment(value)}
              styles={styles}
            />
          ))}
        </OptionGrid>
      </>,
      <>
        <QuestionHeader
          eyebrow={intakeQuestionLabel(6)}
          title="Do you currently have joint pain or movements you need to avoid?"
          styles={styles}
        />
        <OptionGrid>
          <Option
            active={!hasRestrictions}
            label="No current issues"
            onPress={() => {
              setHasRestrictions(false);
              setPainRegions([]);
            }}
            styles={styles}
          />
          <Option
            active={hasRestrictions}
            label="Yes"
            onPress={() => setHasRestrictions(true)}
            styles={styles}
          />
        </OptionGrid>
        {hasRestrictions ? (
          <View style={styles.restrictionWrap}>
            <Text style={styles.fieldLabel}>Select the area</Text>
            <OptionGrid>
              {PAIN_REGIONS.map(([value, label]) => (
                <Option
                  key={value}
                  active={painRegions.includes(value)}
                  label={label}
                  onPress={() =>
                    setPainRegions((current) =>
                      current.includes(value)
                        ? current.filter((region) => region !== value)
                        : [...current, value],
                    )
                  }
                  styles={styles}
                />
              ))}
            </OptionGrid>
            <Text style={styles.fieldLabel}>
              Tell us which movement bothers you (optional)
            </Text>
            <TextInput
              value={restrictionNotes}
              onChangeText={setRestrictionNotes}
              placeholder="Barbell bench press hurts my right shoulder."
              placeholderTextColor={theme.colors.textMuted}
              multiline
              style={[styles.input, styles.notesInput]}
            />
            <Text style={styles.disclaimer}>
              FitFo does not provide medical or rehabilitation advice. Stop any
              movement that causes pain and speak with a qualified medical
              professional when needed.
            </Text>
          </View>
        ) : null}
      </>,
    ];
    return (
      <Screen styles={styles}>
        {onProgramReady ? (
          <View style={styles.requiredNotice}>
            <Ionicons
              name="lock-closed-outline"
              color={theme.colors.primary}
              size={17}
            />
            <Text style={styles.requiredNoticeText}>
              Complete this quick setup to unlock your community.
            </Text>
          </View>
        ) : null}
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${
                  ((intakeStep + 1) /
                    COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT) *
                  100
                }%`,
              },
            ]}
          />
        </View>
        {questions[intakeStep]}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.buttonRow}>
          {intakeStep > 0 ? (
            <SecondaryButton
              label="Back"
              onPress={() => setIntakeStep((step) => step - 1)}
              styles={styles}
            />
          ) : null}
          <PrimaryButton
            label={
              intakeStep ===
              COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT - 1
                ? "Review answers"
                : "Continue"
            }
            onPress={nextIntakeStep}
            styles={styles}
          />
        </View>
      </Screen>
    );
  };

  const renderReview = () => (
    <Screen styles={styles}>
      <QuestionHeader
        eyebrow="Ready to match"
        title="Your program setup"
        subtitle="These answers select a proven template immediately."
        styles={styles}
      />
      <View style={styles.summaryCard}>
        <SummaryRow label="Training" value={`${trainingDays} days per week`} styles={styles} />
        <SummaryRow
          label="Schedule"
          value={preferredDays.map(communityWeekdayLabel).join(", ")}
          styles={styles}
        />
        <SummaryRow label="Goal" value={communityGoalLabel(goal)} styles={styles} />
        <SummaryRow
          label="Experience"
          value={experience === "beginner" ? "New or returning" : "Experienced"}
          styles={styles}
        />
        <SummaryRow label="Equipment" value={communityEquipmentLabel(equipment)} styles={styles} />
        <SummaryRow
          label="Restrictions"
          value={
            hasRestrictions
              ? painRegions
                  .map((region) =>
                    PAIN_REGIONS.find(([value]) => value === region)?.[1] ?? region,
                  )
                  .join(", ")
              : "None"
          }
          styles={styles}
        />
      </View>
      <View style={styles.matchingCard}>
        {busy ? <ActivityIndicator color={theme.colors.primary} /> : null}
        <Text style={styles.matchingText}>Matching you with the right program…</Text>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton
        label={busy ? "Matching…" : "Create my program"}
        onPress={() => void createProgram()}
        disabled={busy}
        styles={styles}
      />
      <SecondaryButton
        label="Edit answers"
        onPress={() => {
          setIntakeStep(0);
          setView("intake");
        }}
        styles={styles}
      />
    </Screen>
  );

  const renderAssigned = () => (
    <Screen styles={styles}>
      <View style={styles.successIcon}>
        <Ionicons name="checkmark" color="#08130E" size={28} />
      </View>
      <QuestionHeader
        eyebrow="Matched instantly"
        title="Your program is ready"
        subtitle={`${program?.days.length ?? trainingDays}-Day ${program?.split_name ?? "Program"}`}
        styles={styles}
      />
      <View style={styles.summaryCard}>
        {program?.days.map((day) => (
          <SummaryRow
            key={day.day_index}
            label={communityWeekdayLabel(day.scheduled_weekday)}
            value={day.day_name}
            styles={styles}
          />
        ))}
      </View>
      <Text style={styles.bodyCopy}>
        Complete two hard working sets for each exercise. Stay within the
        assigned rep range. Once both sets reach the top of the range, your
        weight will increase.
      </Text>
      <Text style={styles.bodyCopy}>
        Technical failure means stopping when you cannot complete another clean
        repetition with acceptable form.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label="View first workout" onPress={() => void openWorkout()} styles={styles} />
      <SecondaryButton label="Program overview" onPress={() => setView("overview")} styles={styles} />
    </Screen>
  );

  const renderOverview = () => (
    <Screen styles={styles}>
      <QuestionHeader
        eyebrow={program?.deload_active ? "Recovery week" : "Your training"}
        title={program ? `${program.days.length}-Day ${program.split_name}` : "Programming"}
        subtitle="Two working sets per exercise · about 45–70 minutes"
        styles={styles}
      />
      {program?.deload_active ? (
        <View style={styles.deloadCard}>
          <Text style={styles.deloadTitle}>Lighter week active</Text>
          <Text style={styles.deloadBody}>
            Use 60% of your normal weight, stay at the bottom of each rep range,
            and stop well before failure.
          </Text>
        </View>
      ) : null}
      <View style={styles.summaryCard}>
        {program?.days.map((day) => (
          <Pressable
            key={day.day_index}
            accessibilityRole="button"
            accessibilityLabel={`View ${day.day_name} workout`}
            onPress={() => {
              hapticLightTap();
              setSelectedDayIndex(day.day_index);
              setView("day");
            }}
            style={({ pressed }) => [
              styles.programDay,
              pressed ? styles.programDayPressed : null,
            ]}
          >
            <View>
              <Text style={styles.dayEyebrow}>
                {communityWeekdayLabel(day.scheduled_weekday)}
              </Text>
              <Text style={styles.dayTitle}>{day.day_name}</Text>
            </View>
            <View style={styles.programDayMeta}>
              <Text style={styles.dayMeta}>
                {day.exercises.filter((exercise) => !exercise.disabled).length} exercises
              </Text>
              <Ionicons
                name="chevron-forward"
                color={theme.colors.textMuted}
                size={18}
              />
            </View>
          </Pressable>
        ))}
      </View>
      <View style={styles.nextCard}>
        <Text style={styles.nextEyebrow}>NEXT WORKOUT</Text>
        <Text style={styles.nextTitle}>{program?.next_workout?.day_name ?? "Ready when you are"}</Text>
        <Text style={styles.nextBody}>
          Sessions stay in order. Missing a calendar day never counts against
          your progress.
        </Text>
      </View>
      {program?.recent_adjustments?.length ? (
        <View style={styles.adjustmentsCard}>
          <View style={styles.adjustmentsHeader}>
            <View style={styles.adjustmentsIconBadge}>
              <Ionicons
                name="sparkles"
                color={theme.colors.primary}
                size={16}
              />
            </View>
            <View style={styles.adjustmentsHeaderCopy}>
              <Text style={styles.adjustmentsEyebrow}>AUTO UPDATES</Text>
              <Text style={styles.adjustmentsTitle}>Recent adjustments</Text>
            </View>
          </View>
          <View style={styles.adjustmentsList}>
            {program.recent_adjustments.slice(0, 3).map((adjustment, index, list) => {
              const presentation = adjustmentPresentation(adjustment);
              const when = formatAdjustmentWhen(adjustment.created_at);
              return (
                <View
                  key={adjustment.id}
                  style={[
                    styles.adjustmentItem,
                    index < list.length - 1 ? styles.adjustmentItemBorder : null,
                  ]}
                >
                  <View style={styles.adjustmentItemIcon}>
                    <Ionicons
                      name={presentation.icon}
                      color={theme.colors.primary}
                      size={16}
                    />
                  </View>
                  <View style={styles.adjustmentItemCopy}>
                    <View style={styles.adjustmentItemMeta}>
                      <Text style={styles.adjustmentItemLabel}>
                        {presentation.label}
                      </Text>
                      {when ? (
                        <Text style={styles.adjustmentItemWhen}>{when}</Text>
                      ) : null}
                    </View>
                    <Text style={styles.adjustmentItemText}>
                      {adjustment.explanation}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton
        label={busy ? "Opening…" : "Start next workout"}
        onPress={() => void openWorkout()}
        disabled={busy}
        styles={styles}
      />
      <SecondaryButton
        label={
          program?.check_in_due
            ? "Weekly check-in"
            : "Weekly check-in available every 7 days"
        }
        onPress={() => {
          if (program?.check_in_due) {
            setCheckWorkouts(
              Math.min(program.completed_sessions, program.days.length),
            );
            setCheckPainExerciseId(
              program.days.flatMap((day) => day.exercises).find((exercise) => !exercise.disabled)?.id ?? null,
            );
            setView("checkin");
          }
        }}
        disabled={!program?.check_in_due}
        styles={styles}
      />
      <SecondaryButton
        label="Request a change"
        onPress={() => void openChangeRequest()}
        styles={styles}
      />
    </Screen>
  );

  const renderDayOverview = () => {
    const day =
      program?.days.find((item) => item.day_index === selectedDayIndex) ??
      null;
    if (!day || !program) {
      return renderOverview();
    }
    const isNextWorkout = day.day_index === program.next_day_index;
    const activeExercises = day.exercises.filter(
      (exercise) => !exercise.disabled,
    );

    return (
      <Screen styles={styles}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to program"
          onPress={() => setView("overview")}
          style={({ pressed }) => [
            styles.inlineBack,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            name="chevron-back"
            color={theme.colors.textPrimary}
            size={18}
          />
          <Text style={styles.inlineBackText}>Program overview</Text>
        </Pressable>
        <QuestionHeader
          eyebrow={communityWeekdayLabel(day.scheduled_weekday)}
          title={day.day_name}
          subtitle={`${activeExercises.length} exercises · 2 working sets each`}
          styles={styles}
        />
        <View style={styles.dayExerciseList}>
          {day.exercises.map((exercise, index) => (
            <View
              key={exercise.id}
              style={[
                styles.dayExerciseCard,
                exercise.disabled ? styles.dayExerciseDisabled : null,
              ]}
            >
              <View style={styles.dayExerciseHeader}>
                <Text style={styles.dayExerciseIndex}>
                  EXERCISE {index + 1}
                </Text>
                {exercise.disabled ? (
                  <Text style={styles.dayExercisePaused}>PAUSED</Text>
                ) : null}
              </View>
              <Text style={styles.dayExerciseTitle}>
                {exercise.display_name}
              </Text>
              <Text style={styles.dayExercisePrescription}>
                2 sets · {exercise.min_reps}–{exercise.max_reps} reps
                {exercise.prescribed_weight != null
                  ? ` · ${exercise.prescribed_weight} lb`
                  : " · choose your starting weight"}
              </Text>
              <Text style={styles.dayExerciseNote}>
                {exercise.disabled
                  ? "This movement is paused while a safe replacement is reviewed."
                  : exercise.progression_explanation}
              </Text>
            </View>
          ))}
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {isNextWorkout ? (
          <PrimaryButton
            label={busy ? "Opening…" : "Start this workout"}
            onPress={() => void openWorkout()}
            disabled={busy}
            styles={styles}
          />
        ) : (
          <View style={styles.previewOnlyNotice}>
            <Ionicons
              name="lock-closed-outline"
              color={theme.colors.textMuted}
              size={18}
            />
            <Text style={styles.previewOnlyText}>
              Preview only. Complete{" "}
              {program.next_workout?.day_name ?? "your next workout"} first.
            </Text>
          </View>
        )}
      </Screen>
    );
  };

  const renderCheckIn = () => {
    const exercises =
      program?.days.flatMap((day) =>
        day.exercises.filter((exercise) => !exercise.disabled),
      ) ?? [];
    return (
      <Screen styles={styles}>
        <QuestionHeader
          eyebrow="Every 7 days"
          title="Weekly check-in"
          subtitle="Five quick answers. Your program only changes when the rules call for it."
          styles={styles}
        />
        <Field label="How many planned workouts did you complete?" styles={styles}>
          <OptionGrid>
            {Array.from({ length: (program?.days.length ?? 4) + 1 }, (_, value) => (
              <Option
                key={value}
                active={checkWorkouts === value}
                label={String(value)}
                onPress={() => setCheckWorkouts(value)}
                styles={styles}
                compact
              />
            ))}
          </OptionGrid>
        </Field>
        <Field label="How has your gym performance felt?" styles={styles}>
          <OptionGrid>
            {([
              ["improving", "Improving"],
              ["same", "About the same"],
              ["declining", "Declining"],
            ] as Array<[CommunityPerformance, string]>).map(([value, label]) => (
              <Option key={value} active={checkPerformance === value} label={label} onPress={() => setCheckPerformance(value)} styles={styles} />
            ))}
          </OptionGrid>
        </Field>
        <Field label="How has your recovery felt?" styles={styles}>
          <OptionGrid>
            {([
              ["good", "Good"],
              ["average", "Average"],
              ["poor", "Poor"],
            ] as Array<[CommunityRecovery, string]>).map(([value, label]) => (
              <Option key={value} active={checkRecovery === value} label={label} onPress={() => setCheckRecovery(value)} styles={styles} />
            ))}
          </OptionGrid>
        </Field>
        <Field label="Are you experiencing joint pain during any exercise?" styles={styles}>
          <OptionGrid>
            <Option active={!checkPain} label="No" onPress={() => setCheckPain(false)} styles={styles} />
            <Option active={checkPain} label="Yes" onPress={() => setCheckPain(true)} styles={styles} />
          </OptionGrid>
          {checkPain ? (
            <View style={styles.restrictionWrap}>
              <Text style={styles.fieldLabel}>Body region</Text>
              <OptionGrid>
                {PAIN_REGIONS.map(([value, label]) => (
                  <Option key={value} active={checkPainRegion === value} label={label} onPress={() => setCheckPainRegion(value)} styles={styles} compact />
                ))}
              </OptionGrid>
              <Text style={styles.fieldLabel}>Exercise</Text>
              <OptionGrid>
                {exercises.map((exercise) => (
                  <Option key={exercise.id} active={checkPainExerciseId === exercise.id} label={exercise.display_name} onPress={() => setCheckPainExerciseId(exercise.id)} styles={styles} />
                ))}
              </OptionGrid>
              <TextInput
                value={checkPainNote}
                onChangeText={setCheckPainNote}
                placeholder="Optional note"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.input}
              />
              <Text style={styles.disclaimer}>
                Stop any movement that causes pain. This check-in does not provide medical advice.
              </Text>
            </View>
          ) : null}
        </Field>
        <Field label="Can you still train the same number of days next week?" styles={styles}>
          <OptionGrid>
            <Option active={sameDays} label="Yes" onPress={() => setSameDays(true)} styles={styles} />
            <Option active={!sameDays} label="No" onPress={() => setSameDays(false)} styles={styles} />
          </OptionGrid>
          {!sameDays ? (
            <SchedulePicker
              days={requestedDays}
              selectedDays={requestedPreferredDays}
              onDaysChange={(days) => {
                setRequestedDays(days);
                setRequestedPreferredDays(DEFAULT_DAYS[days]);
              }}
              onToggleDay={(day) =>
                togglePreferredDay(
                  day,
                  requestedDays,
                  requestedPreferredDays,
                  setRequestedPreferredDays,
                )
              }
              styles={styles}
            />
          ) : null}
        </Field>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <PrimaryButton label={busy ? "Saving…" : "Submit check-in"} onPress={() => void submitCheckIn()} disabled={busy} styles={styles} />
        <SecondaryButton label="Back" onPress={() => setView("overview")} styles={styles} />
      </Screen>
    );
  };

  const renderSchedule = () => (
    <Screen styles={styles}>
      <QuestionHeader
        eyebrow="Next program cycle"
        title="Edit training schedule"
        subtitle="Changing your day count selects the matching proven split. Matching exercise progress carries over."
        styles={styles}
      />
      <SchedulePicker
        days={requestedDays}
        selectedDays={requestedPreferredDays}
        onDaysChange={(days) => {
          setRequestedDays(days);
          setRequestedPreferredDays(DEFAULT_DAYS[days]);
        }}
        onToggleDay={(day) =>
          togglePreferredDay(
            day,
            requestedDays,
            requestedPreferredDays,
            setRequestedPreferredDays,
          )
        }
        styles={styles}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label={busy ? "Updating…" : "Update schedule"} onPress={() => void submitSchedule()} disabled={busy} styles={styles} />
      <SecondaryButton label="Cancel" onPress={() => setView("overview")} styles={styles} />
    </Screen>
  );

  const renderChangeRequest = () => {
    const canRequest = changeRequestStatus?.can_request !== false;
    const availableAt = changeRequestStatus?.next_available_at
      ? new Date(changeRequestStatus.next_available_at).toLocaleString()
      : null;
    return (
      <Screen styles={styles}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to program"
          onPress={() => {
            setError(null);
            setView("overview");
          }}
          style={({ pressed }) => [
            styles.inlineBack,
            pressed ? styles.pressed : null,
          ]}
        >
          <Ionicons
            name="chevron-back"
            color={theme.colors.textPrimary}
            size={18}
          />
          <Text style={styles.inlineBackText}>Program overview</Text>
        </Pressable>
        <QuestionHeader
          eyebrow="Program support"
          title="Request a change"
          subtitle="Tell us exactly what you want changed in your current program."
          styles={styles}
        />
        <View style={styles.changeWarning}>
          <Ionicons
            name="warning-outline"
            color={theme.colors.primary}
            size={22}
          />
          <View style={styles.changeWarningCopy}>
            <Text style={styles.changeWarningTitle}>
              One request every 24 hours
            </Text>
            <Text style={styles.changeWarningBody}>
              To prevent spam, put every change you want into this message
              before sending it.
            </Text>
          </View>
        </View>
        {!canRequest ? (
          <View style={styles.requestLockedCard}>
            <Ionicons
              name="time-outline"
              color={theme.colors.textMuted}
              size={20}
            />
            <Text style={styles.requestLockedText}>
              You already sent a request. You can send another
              {availableAt ? ` after ${availableAt}.` : " after 24 hours."}
            </Text>
          </View>
        ) : (
          <>
            <View>
              <Text style={styles.fieldLabel}>All requested changes</Text>
              <TextInput
                value={changeMessage}
                onChangeText={setChangeMessage}
                placeholder="Example: Replace barbell bench press, move lower body to Friday, and add more back work."
                placeholderTextColor={theme.colors.textMuted}
                maxLength={2000}
                multiline
                style={[styles.input, styles.changeRequestInput]}
              />
              <Text style={styles.characterCount}>
                {changeMessage.length}/2,000
              </Text>
            </View>
            <View style={styles.changePhotosSection}>
              <View>
                <Text style={styles.fieldLabel}>Pictures (optional)</Text>
                <Text style={styles.disclaimer}>
                  Add up to {MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS} photos if
                  they help explain what you mean.
                </Text>
              </View>
              {changePhotos.length ? (
                <View style={styles.changePhotoGrid}>
                  {changePhotos.map((photo, index) => (
                    <View
                      key={`${photo.uri}-${index}`}
                      style={styles.changePhotoWrap}
                    >
                      <Image
                        source={{ uri: photo.uri }}
                        contentFit="cover"
                        style={styles.changePhoto}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove photo ${index + 1}`}
                        onPress={() =>
                          setChangePhotos((current) =>
                            current.filter(
                              (_, photoIndex) => photoIndex !== index,
                            ),
                          )
                        }
                        style={styles.removePhotoButton}
                      >
                        <Ionicons name="close" color="#FFF" size={15} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
              {changePhotos.length < MAX_COMMUNITY_CHANGE_REQUEST_PHOTOS ? (
                <SecondaryButton
                  label={
                    changePhotos.length
                      ? "Add more pictures"
                      : "Add pictures (optional)"
                  }
                  onPress={() => void addChangePhotos()}
                  styles={styles}
                />
              ) : null}
            </View>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <PrimaryButton
              label={busy ? "Sending…" : "Send change request"}
              onPress={() => void submitChangeRequest()}
              disabled={busy || changeMessage.trim().length < 10}
              styles={styles}
            />
          </>
        )}
        {busy && !changeMessage ? (
          <View style={styles.matchingCard}>
            <ActivityIndicator color={theme.colors.primary} />
            <Text style={styles.matchingText}>Checking request status…</Text>
          </View>
        ) : null}
        {error && !canRequest ? <Text style={styles.error}>{error}</Text> : null}
      </Screen>
    );
  };

  const renderResult = () => (
    <Screen styles={styles}>
      <View style={styles.successIcon}>
        <Ionicons name="checkmark" color="#08130E" size={28} />
      </View>
      <QuestionHeader
        eyebrow="Done"
        title={resultTitle}
        subtitle={
          resultTitle === "Change request sent"
            ? "Your request is on its way to FitFo support."
            : "Here is what changes next."
        }
        styles={styles}
      />
      <View style={styles.summaryCard}>
        {Array.from(new Set(resultMessages)).map((message, index) => (
          <View key={`${message}-${index}`} style={styles.adjustmentRow}>
            <Ionicons name="arrow-forward-circle-outline" color={theme.colors.primary} size={19} />
            <Text style={styles.adjustmentText}>{message}</Text>
          </View>
        ))}
      </View>
      <PrimaryButton label="Back to program" onPress={() => setView("overview")} styles={styles} />
    </Screen>
  );

  if (view === "loading") {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.colors.primary} size="large" />
        <Text style={styles.loadingText}>Loading your programming…</Text>
      </View>
    );
  }

  if (view === "unavailable") {
    return (
      <Screen styles={styles}>
        <QuestionHeader
          eyebrow="Membership updated"
          title="Community programming is unavailable"
          subtitle={
            error ??
            "Your saved workout history is preserved if your membership changes."
          }
          styles={styles}
        />
      </Screen>
    );
  }

  if (view === "intake") return renderIntake();
  if (view === "review") return renderReview();
  if (view === "assigned") return renderAssigned();
  if (view === "day") return renderDayOverview();
  if (view === "checkin") return renderCheckIn();
  if (view === "schedule") return renderSchedule();
  if (view === "change-request") return renderChangeRequest();
  if (view === "result") return renderResult();
  return renderOverview();
}

function Screen({ children, styles }: { children: React.ReactNode; styles: Styles }) {
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

function QuestionHeader({
  eyebrow,
  title,
  subtitle,
  styles,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  styles: Styles;
}) {
  return (
    <View style={styles.header}>
      <Text style={styles.eyebrow}>{eyebrow.toUpperCase()}</Text>
      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

function OptionGrid({ children }: { children: React.ReactNode }) {
  return <View style={{ gap: 9 }}>{children}</View>;
}

function Option({
  active,
  label,
  onPress,
  styles,
  compact = false,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
  styles: Styles;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        hapticLightTap();
        onPress();
      }}
      style={[
        styles.option,
        compact ? styles.optionCompact : null,
        active ? styles.optionActive : null,
      ]}
    >
      <Text style={[styles.optionText, active ? styles.optionTextActive : null]}>
        {label}
      </Text>
      {active ? <Ionicons name="checkmark-circle" color="#FF8B45" size={20} /> : null}
    </Pressable>
  );
}

function Field({
  label,
  children,
  styles,
}: {
  label: string;
  children: React.ReactNode;
  styles: Styles;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
    </View>
  );
}

function SummaryRow({
  label,
  value,
  styles,
}: {
  label: string;
  value: string;
  styles: Styles;
}) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  disabled = false,
  styles,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.primaryButton,
        pressed ? styles.pressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <Text style={styles.primaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  disabled = false,
  styles,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.secondaryButton,
        pressed ? styles.pressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

function SchedulePicker({
  days,
  selectedDays,
  onDaysChange,
  onToggleDay,
  styles,
}: {
  days: number;
  selectedDays: CommunityWeekday[];
  onDaysChange: (days: number) => void;
  onToggleDay: (day: CommunityWeekday) => void;
  styles: Styles;
}) {
  return (
    <View style={styles.schedulePicker}>
      <Text style={styles.fieldLabel}>Days per week</Text>
      <View style={styles.numberOptions}>
        {[2, 3, 4, 5, 6].map((value) => (
          <Pressable
            key={value}
            onPress={() => onDaysChange(value)}
            style={[styles.numberOption, days === value ? styles.optionActive : null]}
          >
            <Text style={days === value ? styles.optionTextActive : styles.optionText}>{value}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.fieldLabel}>Preferred days</Text>
      <OptionGrid>
        {COMMUNITY_WEEKDAYS.map((day) => (
          <Option
            key={day}
            active={selectedDays.includes(day)}
            label={communityWeekdayLabel(day)}
            onPress={() => onToggleDay(day)}
            styles={styles}
            compact
          />
        ))}
      </OptionGrid>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.background },
    content: { padding: 18, paddingBottom: 120, gap: 14 },
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 14,
      backgroundColor: theme.colors.background,
    },
    loadingText: { color: theme.colors.textSecondary, fontFamily: F.regular },
    progressTrack: {
      height: 4,
      backgroundColor: theme.colors.track,
      borderRadius: 999,
      overflow: "hidden",
      marginBottom: 8,
    },
    progressFill: { height: "100%", backgroundColor: theme.colors.primary },
    requiredNotice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.35)",
      backgroundColor: "rgba(255,111,34,0.1)",
    },
    requiredNoticeText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textPrimary,
    },
    header: { gap: 7, marginBottom: 7 },
    eyebrow: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      color: theme.colors.primary,
    },
    title: {
      fontFamily: F.black,
      fontSize: 31,
      lineHeight: 35,
      color: theme.colors.textPrimary,
    },
    subtitle: {
      fontFamily: F.regular,
      fontSize: 15,
      lineHeight: 22,
      color: theme.colors.textSecondary,
    },
    option: {
      minHeight: 54,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    optionCompact: { minHeight: 45, paddingVertical: 10 },
    optionActive: {
      borderColor: "rgba(255,111,34,0.65)",
      backgroundColor: "rgba(255,111,34,0.13)",
    },
    optionText: {
      flex: 1,
      fontFamily: F.medium,
      color: theme.colors.textSecondary,
      fontSize: 15,
    },
    optionTextActive: { color: theme.colors.textPrimary, fontFamily: F.bold },
    fieldLabel: {
      fontFamily: F.bold,
      color: theme.colors.textPrimary,
      fontSize: 15,
      marginBottom: 8,
    },
    restrictionWrap: { marginTop: 12, gap: 10 },
    input: {
      minHeight: 48,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surfaceMuted,
      color: theme.colors.textPrimary,
      fontFamily: F.regular,
      paddingHorizontal: 13,
      paddingVertical: 12,
    },
    notesInput: { minHeight: 92, textAlignVertical: "top" },
    disclaimer: {
      fontFamily: F.regular,
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.textMuted,
    },
    error: {
      fontFamily: F.medium,
      color: "#FF6B6B",
      fontSize: 14,
      lineHeight: 20,
    },
    buttonRow: { flexDirection: "row", gap: 10, marginTop: 4 },
    primaryButton: {
      minHeight: 52,
      flex: 1,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
      paddingHorizontal: 18,
      marginTop: 3,
    },
    primaryButtonText: {
      color: "#1A0A02",
      fontFamily: F.bold,
      fontSize: 15,
    },
    secondaryButton: {
      minHeight: 48,
      flex: 1,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      paddingHorizontal: 16,
      marginTop: 3,
    },
    secondaryButtonText: {
      color: theme.colors.textSecondary,
      fontFamily: F.bold,
      fontSize: 14,
    },
    pressed: { opacity: 0.7, transform: [{ scale: 0.99 }] },
    disabled: { opacity: 0.45 },
    summaryCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
      padding: 15,
      gap: 2,
    },
    summaryRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 14,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    summaryLabel: {
      fontFamily: F.medium,
      fontSize: 13,
      color: theme.colors.textMuted,
    },
    summaryValue: {
      flex: 1,
      textAlign: "right",
      fontFamily: F.bold,
      fontSize: 14,
      color: theme.colors.textPrimary,
    },
    matchingCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingVertical: 8,
    },
    matchingText: {
      fontFamily: F.medium,
      color: theme.colors.textSecondary,
      fontSize: 13,
    },
    successIcon: {
      width: 54,
      height: 54,
      borderRadius: 27,
      backgroundColor: "#3DDC97",
      alignItems: "center",
      justifyContent: "center",
    },
    bodyCopy: {
      fontFamily: F.regular,
      fontSize: 14,
      lineHeight: 21,
      color: theme.colors.textSecondary,
    },
    deloadCard: {
      borderRadius: 15,
      padding: 15,
      backgroundColor: "rgba(91,140,255,0.12)",
      borderWidth: 1,
      borderColor: "rgba(91,140,255,0.3)",
      gap: 5,
    },
    deloadTitle: { fontFamily: F.bold, fontSize: 15, color: theme.colors.textPrimary },
    deloadBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
    },
    programDay: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      minHeight: 68,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    programDayPressed: {
      opacity: 0.65,
      transform: [{ scale: 0.995 }],
    },
    programDayMeta: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    dayEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1,
      color: theme.colors.primary,
      textTransform: "uppercase",
    },
    dayTitle: { fontFamily: F.bold, fontSize: 16, color: theme.colors.textPrimary },
    dayMeta: { fontFamily: F.medium, fontSize: 12, color: theme.colors.textMuted },
    inlineBack: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 38,
      paddingHorizontal: 11,
      borderRadius: 999,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    inlineBackText: {
      fontFamily: F.bold,
      fontSize: 13,
      color: theme.colors.textPrimary,
    },
    dayExerciseList: { gap: 10 },
    dayExerciseCard: {
      borderRadius: 15,
      padding: 15,
      gap: 6,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    dayExerciseDisabled: { opacity: 0.55 },
    dayExerciseHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    dayExerciseIndex: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.1,
      color: theme.colors.primary,
    },
    dayExercisePaused: {
      fontFamily: F.bold,
      fontSize: 9,
      letterSpacing: 0.8,
      color: theme.colors.textMuted,
    },
    dayExerciseTitle: {
      fontFamily: F.black,
      fontSize: 18,
      color: theme.colors.textPrimary,
    },
    dayExercisePrescription: {
      fontFamily: F.bold,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textSecondary,
    },
    dayExerciseNote: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
    },
    previewOnlyNotice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 9,
      padding: 14,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    previewOnlyText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.textMuted,
    },
    nextCard: {
      borderRadius: 17,
      padding: 17,
      backgroundColor: "#181818",
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.3)",
      gap: 5,
    },
    nextEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      color: theme.colors.primary,
    },
    nextTitle: { fontFamily: F.black, fontSize: 22, color: "#FFF" },
    nextBody: { fontFamily: F.regular, fontSize: 13, lineHeight: 19, color: "#A9A9A9" },
    section: { gap: 9, marginTop: 5 },
    sectionTitle: { fontFamily: F.bold, fontSize: 17, color: theme.colors.textPrimary },
    adjustmentsCard: {
      borderRadius: 17,
      padding: 16,
      gap: 14,
      backgroundColor: theme.colors.surface,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.28)",
    },
    adjustmentsHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    adjustmentsIconBadge: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,111,34,0.14)",
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.35)",
    },
    adjustmentsHeaderCopy: { flex: 1, gap: 2 },
    adjustmentsEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 1.2,
      color: theme.colors.primary,
    },
    adjustmentsTitle: {
      fontFamily: F.black,
      fontSize: 18,
      letterSpacing: -0.3,
      color: theme.colors.textPrimary,
    },
    adjustmentsList: {
      borderRadius: 14,
      overflow: "hidden",
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
    },
    adjustmentItem: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 11,
      paddingHorizontal: 13,
      paddingVertical: 13,
    },
    adjustmentItemBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.borderSoft,
    },
    adjustmentItemIcon: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,111,34,0.12)",
      marginTop: 1,
    },
    adjustmentItemCopy: { flex: 1, gap: 4 },
    adjustmentItemMeta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    adjustmentItemLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 0.7,
      textTransform: "uppercase",
      color: theme.colors.primary,
    },
    adjustmentItemWhen: {
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textMuted,
    },
    adjustmentItemText: {
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textPrimary,
    },
    adjustmentRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 9,
      paddingVertical: 8,
    },
    adjustmentText: {
      flex: 1,
      fontFamily: F.regular,
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
    },
    changeWarning: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 11,
      borderRadius: 15,
      padding: 15,
      borderWidth: 1,
      borderColor: "rgba(255,111,34,0.38)",
      backgroundColor: "rgba(255,111,34,0.1)",
    },
    changeWarningCopy: { flex: 1, gap: 4 },
    changeWarningTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      color: theme.colors.textPrimary,
    },
    changeWarningBody: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
    },
    requestLockedCard: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 10,
      padding: 15,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
    requestLockedText: {
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
      color: theme.colors.textSecondary,
    },
    changeRequestInput: {
      minHeight: 170,
      textAlignVertical: "top",
    },
    characterCount: {
      marginTop: 6,
      textAlign: "right",
      fontFamily: F.medium,
      fontSize: 11,
      color: theme.colors.textMuted,
    },
    changePhotosSection: { gap: 10 },
    changePhotoGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 9,
    },
    changePhotoWrap: {
      width: 96,
      height: 96,
      borderRadius: 12,
      overflow: "visible",
    },
    changePhoto: {
      width: "100%",
      height: "100%",
      borderRadius: 12,
      backgroundColor: theme.colors.surfaceMuted,
    },
    removePhotoButton: {
      position: "absolute",
      top: -7,
      right: -7,
      width: 25,
      height: 25,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "#D84B4B",
      borderWidth: 2,
      borderColor: theme.colors.background,
    },
    schedulePicker: { gap: 10, marginTop: 8 },
    numberOptions: { flexDirection: "row", gap: 8 },
    numberOption: {
      flex: 1,
      height: 46,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 11,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor: theme.colors.surface,
    },
  });

type Styles = ReturnType<typeof createStyles>;
