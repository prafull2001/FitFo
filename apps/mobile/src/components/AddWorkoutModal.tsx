import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Text, TextInput } from "./LocalizedText";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { FitFoModal, useScreenInsets } from "../lib/appInsets";

import { FitfoLoadingAnimation } from "./FitfoLoadingAnimation";
import { getBrandAccent } from "./WorkoutCard";
import {
  ScheduleTimePicker,
  useDefaultScheduleTimeMinutes,
} from "./ScheduleTimePicker";
import { GenerateTodayWorkoutSection } from "./GenerateTodayWorkoutSection";
import { DocumentWorkoutImportButton } from "./DocumentWorkoutImportButton";
import { VoiceWorkoutButton } from "./VoiceWorkoutButton";
import { ProBadge } from "./ProLock";
import { useEntitlements } from "../context/EntitlementsContext";
import { F } from "../lib/fonts";
import { getCreatorDisplayLabel } from "../lib/fitfo";
import { formatScheduleDateAndTime } from "../lib/scheduleTime";
import { getStatusInfo } from "../lib/status";
import type { VoiceWorkoutDraft } from "../lib/voiceWorkout";
import type { GeneratedQuickStartWorkout } from "../lib/quickStart/workoutGenerator";
import { getTheme, type ThemeMode } from "../theme";
import type {
  CompletedWorkoutRecord,
  JobResponse,
  SavedRoutinePreview,
} from "../types";

interface AddWorkoutModalProps {
  visible: boolean;
  isSubmitting: boolean;
  isScheduling?: boolean;
  isSaving?: boolean;
  job: JobResponse | null;
  /** Canonical job id we're polling (must match job.id whenever job is shown). */
  ingestionJobId?: string | null;
  routine: SavedRoutinePreview | null;
  error: string | null;
  initialUrl?: string | null;
  autoSubmit?: boolean;
  // When the user opts to "be notified when this is ready", we close the
  // modal but keep the polling alive in the background. `remember=true` means
  // the user checked "always notify me" so future slow imports still show this
  // sheet but arrive with that checkbox already selected — they explicitly tap
  // "Notify me" to minimize; nothing auto-dismisses mid-compile.
  onContinueInBackground?: (opts: { remember: boolean }) => void;
  // True once the user has opted into auto-notify-on-slow-imports. Pre-checks
  // that preference on the slow-import sheet; modal stays visible until they
  // choose "Notify me" or the workout finishes.
  autoNotifyImports?: boolean;
  onClose: () => void;
  onSubmit: (url: string) => void;
  /** Opens the schedule-a-workout picker (any day). */
  onScheduleWorkout?: () => void;
  /** Next upcoming scheduled workout for the Scheduled filter pill. */
  scheduledRoutine?: SavedRoutinePreview | null;
  /** Start the next upcoming scheduled workout from the create sheet. */
  onStartScheduled?: (routine: SavedRoutinePreview) => void;
  onCreateManual: () => void;
  /** Opens the cardio / conditioning log sheet (runs, bike, etc.). */
  onLogCardio?: () => void;
  /**
   * Build a workout plan ahead of time (no live timer). Saves a draft to the
   * library and opens the plan editor so users can author exercises + sets and
   * then schedule it for any day — the "create in advance" flow.
   */
  onBuildForLater?: () => void;
  /** Opens the join-a-community / creator discovery flow. Pushes coaches at the top of the sheet. */
  onJoinCommunity?: () => void;
  onStartGeneratedToday?: (workout: GeneratedQuickStartWorkout) => void;
  /**
   * When true, every add method saves the workout to the library instead of
   * starting a live session (used when the modal is opened from the Library).
   */
  saveToLibrary?: boolean;
  /** Save-mode variant of `onStartGeneratedToday` — persists to library, no timer. */
  onSaveGeneratedForLater?: (workout: GeneratedQuickStartWorkout) => void;
  completedWorkouts?: readonly CompletedWorkoutRecord[];
  userId?: string | null;
  onSaveImported: () => void;
  onScheduleImported: (
    scheduledFor: string,
    scheduledTimeMinutes: number,
  ) => void;
  onStartImported: () => void;
  /** Auth token for the voice-workout endpoint. When omitted, the mic is hidden. */
  accessToken?: string | null;
  /** Fired when a spoken request produces a full workout draft. */
  onVoiceWorkoutDraft?: (draft: VoiceWorkoutDraft) => void;
  themeMode?: ThemeMode;
}

// Wall-clock fallback: how long to wait before offering to keep building in
// the background when the predictive signal is unavailable. Short enough
// that users see it on genuinely slow imports (>=60s of pipeline work) but
// long enough that fast (<15s) ones never see it.
const SLOW_IMPORT_THRESHOLD_MS = 15_000;
// Predictive threshold: any video whose source duration exceeds this is
// expected to take >25s of total pipeline time (Whisper runs at ~1/4 real
// time plus ~20s of fixed overhead for fetch/OCR/parse). When we know the
// duration up front we surface the opt-in immediately, before the wall
// clock reaches the fallback threshold.
const PREDICTED_SLOW_DURATION_SEC = 30;
// Statuses that justify the slow-import opt-in. Once the job moves to
// `parsing` the work is almost done so prompting the user to leave is
// counter-productive.
const SLOW_IMPORT_STATUSES = new Set(["pending", "fetching", "transcribing"]);
const SOCIAL_CLIPBOARD_URL_PATTERN =
  /(?:https?:\/\/)?(?:(?:www|m|vm|vt)\.)?(?:tiktok\.com|instagram\.com|instagr\.am)\/[^\s"'<>]+/i;

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_LABELS = [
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

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildUpcomingDates(count: number): Date[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days: Date[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = new Date(today);
    next.setDate(today.getDate() + index);
    days.push(next);
  }
  return days;
}

function formatReadableDate(date: Date): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const reference = new Date(date);
  reference.setHours(0, 0, 0, 0);
  const diffDays = Math.round(
    (reference.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );
  if (diffDays === 0) {
    return "Today";
  }
  if (diffDays === 1) {
    return "Tomorrow";
  }
  return `${DAY_LABELS[reference.getDay()]}, ${MONTH_LABELS[reference.getMonth()]} ${reference.getDate()}`;
}

function extractSupportedClipboardUrl(text: string): string | null {
  const match = text.trim().match(SOCIAL_CLIPBOARD_URL_PATTERN);
  if (!match) {
    return null;
  }
  const cleanUrl = match[0].replace(/[),.;!?]+$/g, "");
  if (/^https?:\/\//i.test(cleanUrl)) {
    return cleanUrl;
  }
  return `https://${cleanUrl}`;
}

function formatClipboardUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
}

export function AddWorkoutModal({
  visible,
  isSubmitting,
  isScheduling = false,
  isSaving = false,
  job,
  routine,
  error,
  onClose,
  onSubmit,
  onScheduleWorkout,
  scheduledRoutine = null,
  onStartScheduled,
  onCreateManual,
  onLogCardio,
  onBuildForLater,
  onJoinCommunity,
  onStartGeneratedToday,
  saveToLibrary = false,
  onSaveGeneratedForLater,
  completedWorkouts = [],
  userId = null,
  onSaveImported,
  onScheduleImported,
  onStartImported,
  onContinueInBackground,
  autoNotifyImports = false,
  initialUrl = null,
  autoSubmit = false,
  ingestionJobId = null,
  accessToken = null,
  onVoiceWorkoutDraft,
  themeMode = "light",
}: AddWorkoutModalProps) {
  const { isPro, promptUpgrade } = useEntitlements();
  const [url, setUrl] = useState("");
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null);
  const [hasDismissedClipboardSuggestion, setHasDismissedClipboardSuggestion] =
    useState(false);
  const [isPickingDate, setIsPickingDate] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const defaultScheduleTimeMinutes = useDefaultScheduleTimeMinutes();
  const [scheduledTimeMinutes, setScheduledTimeMinutes] = useState(
    defaultScheduleTimeMinutes,
  );
  // Slow-import opt-in card state. `compileStartedAt` flips on when the
  // first compiling render happens; the timer flips `slowImport` true after
  // the threshold. `slowImportDismissed` hides the card if the user picked
  // "Keep waiting" so it doesn't keep flapping back. `rememberAutoNotify`
  // backs the "Always notify me" checkbox.
  const [compileStartedAt, setCompileStartedAt] = useState<number | null>(null);
  const [slowImportElapsed, setSlowImportElapsed] = useState(false);
  const [slowImportDismissed, setSlowImportDismissed] = useState(false);
  const [rememberAutoNotify, setRememberAutoNotify] = useState(false);
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  // Guards duplicate "Notify me" taps firing `onContinueInBackground` twice.
  const autoPromotedRef = useRef(false);
  const autoSubmittedRef = useRef<string | null>(null);
  const wasVisibleRef = useRef(visible);
  const theme = getTheme(themeMode);
  const styles = createStyles(theme);
  const accent = getBrandAccent(theme);
  const { width: screenWidth } = useWindowDimensions();
  const insets = useScreenInsets();
  const isCompactPhone = screenWidth <= 430;
  const readClipboardSuggestion = useCallback(async () => {
    try {
      const clipboardText = await Clipboard.getStringAsync();
      setClipboardUrl(extractSupportedClipboardUrl(clipboardText));
    } catch {
      setClipboardUrl(null);
    }
  }, []);

  // Reset transient local state when the modal transitions from closed -> open
  // (not the other way around). Resetting on close would cause the visible
  // content to flip (e.g. date picker snapping back to the URL form) while the
  // modal is still fading out, which reads as the modal "popping" a second
  // time. Parent-driven props (routine, job, etc.) are held stable for the
  // same reason via a delayed cleanup in App.tsx.
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      // Opening with `initialUrl` (share/deep link) must keep the staged URL —
      // otherwise the reset below races the prefilled-effect and ingest goes blank.
      if (!initialUrl) {
        setUrl("");
      }
      setClipboardUrl(null);
      setHasDismissedClipboardSuggestion(false);
      setIsPickingDate(false);
      setSelectedDate(null);
      setVoiceSheetOpen(false);
      autoSubmittedRef.current = null;
    }
    wasVisibleRef.current = visible;
  }, [initialUrl, visible]);

  useEffect(() => {
    if (!visible || !initialUrl) {
      return;
    }
    setUrl(initialUrl);

    if (!autoSubmit) {
      return;
    }
    if (autoSubmittedRef.current === initialUrl) {
      return;
    }
    autoSubmittedRef.current = initialUrl;
    // Defer to the next tick so React flushes the URL state first.
    const handle = setTimeout(() => {
      onSubmit(initialUrl);
    }, 0);
    return () => clearTimeout(handle);
  }, [autoSubmit, initialUrl, onSubmit, visible]);

  useEffect(() => {
    if (!visible) {
      setVoiceSheetOpen(false);
    }
  }, [visible]);

  const trimmedUrl = useMemo(() => url.trim(), [url]);
  const showClipboardCard =
    !initialUrl &&
    !trimmedUrl &&
    !hasDismissedClipboardSuggestion &&
    clipboardUrl != null;
  const clipboardUrlDisplay = clipboardUrl ? formatClipboardUrl(clipboardUrl) : "";
  const showVoiceOption = Boolean(accessToken && onVoiceWorkoutDraft);
  const handleImportClipboardUrl = useCallback(() => {
    if (!clipboardUrl) {
      return;
    }
    setUrl(clipboardUrl);
    onSubmit(clipboardUrl);
  }, [clipboardUrl, onSubmit]);
  const handlePasteFromClipboard = useCallback(async () => {
    try {
      const clipboardText = (await Clipboard.getStringAsync()).trim();
      const supportedUrl = extractSupportedClipboardUrl(clipboardText);
      setClipboardUrl(supportedUrl);
      if (supportedUrl) {
        setHasDismissedClipboardSuggestion(true);
        setUrl(supportedUrl);
        return;
      }
      if (clipboardText) {
        setUrl(clipboardText);
      }
    } catch {
      // Leave the current input alone if the OS denies clipboard access.
    }
  }, []);
  const handlePasteDifferentLink = useCallback(() => {
    setHasDismissedClipboardSuggestion(true);
    setUrl("");
  }, []);

  const effectiveJob =
    ingestionJobId != null && job != null && job.id === ingestionJobId
      ? job
      : null;
  const isPolling =
    effectiveJob != null &&
    effectiveJob.status !== "complete" &&
    effectiveJob.status !== "failed";
  const info = getStatusInfo(effectiveJob?.status ?? "pending", themeMode);
  const workoutPlan = routine?.workoutPlan ?? null;
  const hasImportedWorkout = workoutPlan != null;
  // First poll round-trip: avoid briefly treating the job as "not running".
  const buildInFlight =
    ingestionJobId != null &&
    effectiveJob === null &&
    (error ?? "").trim() === "";

  // While the import job is running we hide the URL input + title and show
  // a focused "compiling" view instead. As soon as the parsed workout comes
  // back (`hasImportedWorkout` flips true) we transition to the preview card.
  const isCompiling =
    !hasImportedWorkout && (isSubmitting || isPolling || buildInFlight);

  // Track when this compile started so we can flip `slowImportElapsed` after
  // the threshold. Reset whenever we leave the compiling state so a future
  // import gets a fresh clock.
  useEffect(() => {
    if (isCompiling) {
      if (compileStartedAt === null) {
        setCompileStartedAt(Date.now());
      }
    } else if (compileStartedAt !== null) {
      setCompileStartedAt(null);
      setSlowImportElapsed(false);
      setSlowImportDismissed(false);
      setRememberAutoNotify(false);
      autoPromotedRef.current = false;
    }
  }, [compileStartedAt, isCompiling]);

  useEffect(() => {
    if (!isCompiling || compileStartedAt === null || slowImportElapsed) {
      return;
    }
    const remaining = Math.max(
      0,
      SLOW_IMPORT_THRESHOLD_MS - (Date.now() - compileStartedAt),
    );
    const timeout = setTimeout(() => setSlowImportElapsed(true), remaining);
    return () => clearTimeout(timeout);
  }, [compileStartedAt, isCompiling, slowImportElapsed]);

  // Predictive signal: once the fetch phase resolves the backend exposes
  // the source video duration, which lets us surface the opt-in *before* the
  // 15s wall clock would have caught it. When duration is missing (older
  // jobs, provider hiccup) we fall back to the timer below.
  const predictedSlow =
    effectiveJob?.video_duration_sec != null &&
    effectiveJob.video_duration_sec > PREDICTED_SLOW_DURATION_SEC;

  // Long-running import UX: offer to keep building in the background.
  const shouldOfferBackground =
    isCompiling &&
    (predictedSlow || slowImportElapsed) &&
    SLOW_IMPORT_STATUSES.has(effectiveJob?.status ?? "pending") &&
    onContinueInBackground != null;

  useEffect(() => {
    if (shouldOfferBackground && autoNotifyImports) {
      setRememberAutoNotify(true);
    }
  }, [autoNotifyImports, shouldOfferBackground]);

  const showSlowImportCard = shouldOfferBackground && !slowImportDismissed;

  const handleNotifyMe = () => {
    if (!onContinueInBackground || autoPromotedRef.current) {
      return;
    }
    autoPromotedRef.current = true;
    onContinueInBackground({ remember: rememberAutoNotify });
  };

  const handleKeepWaiting = () => {
    setSlowImportDismissed(true);
  };
  const creatorHandle = useMemo(
    () => getCreatorDisplayLabel(routine?.sourceUrl ?? null, routine?.title),
    [routine?.sourceUrl, routine?.title],
  );
  const upcomingDates = useMemo(() => buildUpcomingDates(14), []);
  const defaultDateIso = upcomingDates[0] ? toIsoDate(upcomingDates[0]) : null;
  const activeSelectedDate = selectedDate ?? defaultDateIso;
  const readableSelectedDate = useMemo(() => {
    if (!activeSelectedDate) {
      return "Pick a date";
    }
    const match = upcomingDates.find((date) => toIsoDate(date) === activeSelectedDate);
    if (!match) {
      return activeSelectedDate;
    }
    return formatReadableDate(match);
  }, [activeSelectedDate, upcomingDates]);

  const handleBeginScheduling = () => {
    if (isScheduling) {
      return;
    }
    setSelectedDate(defaultDateIso);
    setScheduledTimeMinutes(defaultScheduleTimeMinutes);
    setIsPickingDate(true);
  };

  const handleCancelScheduling = () => {
    setIsPickingDate(false);
    setSelectedDate(null);
    setScheduledTimeMinutes(defaultScheduleTimeMinutes);
  };

  const handleConfirmSchedule = () => {
    if (!activeSelectedDate || isScheduling) {
      return;
    }
    onScheduleImported(activeSelectedDate, scheduledTimeMinutes);
  };

  const scheduleConfirmLabel = useMemo(() => {
    if (!activeSelectedDate) {
      return "Schedule workout";
    }
    return `Schedule for ${formatScheduleDateAndTime(
      activeSelectedDate,
      scheduledTimeMinutes,
    )}`;
  }, [activeSelectedDate, scheduledTimeMinutes]);

  const useCreateWorkoutSheet = Boolean(onStartGeneratedToday);

  return (
    <FitFoModal
      animationType="slide"
      visible={visible}
      transparent
      // Pin to overFullScreen so the screen presenting this modal doesn't
      // recede into an iOS page-sheet card behind it (which shows up as a
      // stray rounded bar + grabber peeking below the sheet).
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
    >
      <View style={useCreateWorkoutSheet ? styles.sheetOverlay : styles.pageRootFlex}>
        {useCreateWorkoutSheet ? (
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={onClose}
            style={styles.sheetBackdrop}
          />
        ) : null}
        <View
          style={[
            useCreateWorkoutSheet ? styles.createSheetRoot : styles.pageRoot,
            useCreateWorkoutSheet
              ? { paddingTop: insets.top, paddingBottom: insets.bottom }
              : { paddingTop: insets.top },
          ]}
        >
          {useCreateWorkoutSheet ? <View style={styles.sheetHandle} /> : null}
          <View style={styles.pageHeader}>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [
                styles.headerCloseButton,
                pressed ? styles.headerCloseButtonPressed : null,
              ]}
            >
              <Ionicons color={theme.colors.textPrimary} name="close" size={20} />
            </Pressable>
            <Text style={styles.headerTitle}>
              {saveToLibrary ? "Add to library" : "Create workout"}
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          <View style={styles.pageSafeArea}>
          <ScrollView
            bounces
            contentContainerStyle={[
              useCreateWorkoutSheet ? styles.createSheetContent : styles.cardContent,
              !useCreateWorkoutSheet && isCompactPhone ? styles.cardContentCompact : null,
              isCompiling ? styles.cardContentCompiling : null,
              useCreateWorkoutSheet && !hasImportedWorkout && !isCompiling
                ? styles.cardContentHero
                : null,
              // Android-only: lift all interactive content above the system
              // navigation bar; the added space below is dead scroll area with
              // nothing to tap. (iOS layout unchanged.)
              !useCreateWorkoutSheet && Platform.OS === "android"
                ? { paddingBottom: (isCompactPhone ? 40 : 48) + insets.bottom }
                : null,
              useCreateWorkoutSheet
                ? {
                    // Scroll slack below Cardio (root already applies safe-area
                    // paddingBottom on the sheet). Kept small so the hero fits
                    // on one screen instead of pushing Cardio below the fold.
                    paddingBottom: 20,
                  }
                : null,
            ]}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={styles.cardScroll}
          >
            {isCompiling ? (
              <View style={styles.compilingBlock}>
                <FitfoLoadingAnimation
                  caption={info.label.toLowerCase()}
                  label="Compiling your workout"
                  showBackground={false}
                  size={156}
                  themeMode={themeMode}
                />
                <Text style={styles.compilingTitle}>Compiling workout</Text>
                <Text style={styles.compilingDescription}>{info.description}</Text>
                <View style={styles.compilingProgress}>
                  <View style={styles.statusHeader}>
                    <Text style={[styles.statusLabel, { color: info.color }]}>
                      {info.label}
                    </Text>
                    <Text style={styles.statusPercent}>
                      {info.progressPercent}%
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${info.progressPercent}%`,
                          backgroundColor: info.color,
                        },
                      ]}
                    />
                  </View>
                </View>
                {/* v1: "Notify me" / slow-import escape hatch hidden.
                    Re-enable by uncommenting this block. The supporting state
                    (showSlowImportCard, handleNotifyMe, handleKeepWaiting,
                    rememberAutoNotify, autoNotifyImports effect) is left
                    intact so flipping it back on is a pure UI change. */}
                {/* {showSlowImportCard ? (
                  <View style={styles.slowImportCard}>
                    <Text style={styles.slowImportTitle}>
                      {predictedSlow && effectiveJob?.video_duration_sec != null
                        ? `This is a ${Math.round(effectiveJob.video_duration_sec)}-second video.`
                        : "This one\u2019s taking a minute."}
                    </Text>
                    <Text style={styles.slowImportBody}>
                      {predictedSlow
                        ? "Transcribing will take about a minute. Keep scrolling; we'll notify you when it's built."
                        : "Long reels need 60-90 seconds to transcribe. Keep scrolling; we'll notify you when it's built."}
                    </Text>
                    <Pressable
                      onPress={() => setRememberAutoNotify((prev) => !prev)}
                      style={styles.slowImportCheckRow}
                      hitSlop={8}
                    >
                      <View
                        style={[
                          styles.slowImportCheckbox,
                          rememberAutoNotify && styles.slowImportCheckboxOn,
                        ]}
                      >
                        {rememberAutoNotify ? (
                          <Ionicons
                            color={theme.colors.surface}
                            name="checkmark"
                            size={14}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.slowImportCheckLabel}>
                        Always notify me, don't ask again
                      </Text>
                    </Pressable>
                    <View style={styles.slowImportActions}>
                      <Pressable
                        onPress={handleKeepWaiting}
                        style={({ pressed }) => [
                          styles.slowImportSecondary,
                          pressed && styles.slowImportSecondaryPressed,
                        ]}
                      >
                        <Text style={styles.slowImportSecondaryText}>
                          Keep waiting
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleNotifyMe}
                        style={({ pressed }) => [
                          styles.slowImportPrimary,
                          pressed && styles.slowImportPrimaryPressed,
                        ]}
                      >
                        <Text style={styles.slowImportPrimaryText}>
                          Notify me
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null} */}
              </View>
            ) : !hasImportedWorkout ? (
              <>
                {onStartGeneratedToday ? (
                  <View style={styles.createWorkoutHeroLayout}>
                    <GenerateTodayWorkoutSection
                      completedWorkouts={completedWorkouts}
                      layout="hero"
                      onStartWorkout={
                        saveToLibrary && onSaveGeneratedForLater
                          ? onSaveGeneratedForLater
                          : onStartGeneratedToday
                      }
                      scheduledRoutine={scheduledRoutine}
                      onStartScheduled={onStartScheduled}
                      onOpenSchedule={onScheduleWorkout}
                      ctaLabel={saveToLibrary ? "Save to library" : undefined}
                      resetKey={visible}
                      themeMode={themeMode}
                      userId={userId}
                    />

                    <View style={styles.createWorkoutAltActions}>
                      <View style={styles.importBentoShell}>
                        {onBuildForLater && !saveToLibrary ? (
                          <>
                            <Pressable
                              accessibilityLabel="Build a workout for later"
                              accessibilityRole="button"
                              onPress={onBuildForLater}
                              style={({ pressed }) => [
                                styles.importBentoRowCell,
                                pressed ? styles.importBentoPressed : null,
                              ]}
                            >
                              <Ionicons
                                color={theme.colors.textMuted}
                                name="calendar-outline"
                                size={20}
                                style={styles.importBentoRowIcon}
                              />
                              <View style={styles.importBentoRowCopy}>
                                <Text style={styles.importBentoTitle}>
                                  Build for later
                                </Text>
                                <Text style={styles.importBentoSub}>
                                  Plan it now, schedule any day
                                </Text>
                              </View>
                              <Ionicons
                                color={theme.colors.textMuted}
                                name="chevron-forward"
                                size={16}
                              />
                            </Pressable>
                            <View style={styles.importBentoDivider} />
                          </>
                        ) : null}

                        {onScheduleWorkout && !saveToLibrary ? (
                          <>
                            <Pressable
                              accessibilityLabel="Schedule a workout"
                              accessibilityRole="button"
                              onPress={onScheduleWorkout}
                              style={({ pressed }) => [
                                styles.importBentoRowCell,
                                pressed ? styles.importBentoPressed : null,
                              ]}
                            >
                              <Ionicons
                                color={theme.colors.textMuted}
                                name="time-outline"
                                size={20}
                                style={styles.importBentoRowIcon}
                              />
                              <View style={styles.importBentoRowCopy}>
                                <Text style={styles.importBentoTitle}>
                                  Schedule
                                </Text>
                                <Text style={styles.importBentoSub}>
                                  Templates, saved, or past sessions
                                </Text>
                              </View>
                              <Ionicons
                                color={theme.colors.textMuted}
                                name="chevron-forward"
                                size={16}
                              />
                            </Pressable>
                            <View style={styles.importBentoDivider} />
                          </>
                        ) : null}

                        <View style={styles.importBentoSplitRow}>
                          {showVoiceOption && onVoiceWorkoutDraft ? (
                            <>
                              <Pressable
                                accessibilityLabel="Voice workout"
                                accessibilityRole="button"
                                onPress={() => {
                                  if (!isPro) {
                                    promptUpgrade("voice_workout");
                                    return;
                                  }
                                  setVoiceSheetOpen(true);
                                }}
                                style={({ pressed }) => [
                                  styles.importBentoSplitCell,
                                  pressed ? styles.importBentoPressed : null,
                                ]}
                              >
                                <Ionicons
                                  color={theme.colors.textMuted}
                                  name="mic-outline"
                                  size={20}
                                  style={styles.importBentoRowIcon}
                                />
                                <View style={styles.importBentoSplitCopy}>
                                  <View style={styles.importBentoTitleRow}>
                                    <Text style={styles.importBentoTitle}>Voice</Text>
                                    {!isPro ? (
                                      <ProBadge themeMode={themeMode} />
                                    ) : null}
                                  </View>
                                  <Text style={styles.importBentoSub}>Just say it</Text>
                                </View>
                              </Pressable>
                              <View style={styles.importBentoVerticalDivider} />
                            </>
                          ) : null}
                          <Pressable
                            accessibilityLabel={saveToLibrary ? "Build manually and save" : "Log manually"}
                            accessibilityRole="button"
                            onPress={
                              saveToLibrary && onBuildForLater
                                ? onBuildForLater
                                : onCreateManual
                            }
                            style={({ pressed }) => [
                              styles.importBentoSplitCell,
                              !(showVoiceOption && onVoiceWorkoutDraft)
                                ? styles.importBentoSplitCellFull
                                : null,
                              pressed ? styles.importBentoPressed : null,
                            ]}
                          >
                            <Ionicons
                              color={theme.colors.textMuted}
                              name="create-outline"
                              size={20}
                              style={styles.importBentoRowIcon}
                            />
                            <View style={styles.importBentoSplitCopy}>
                              <Text style={styles.importBentoTitle}>Manual</Text>
                              <Text style={styles.importBentoSub}>
                                {saveToLibrary ? "Build & save" : "Log live"}
                              </Text>
                            </View>
                          </Pressable>
                        </View>

                        {accessToken && onVoiceWorkoutDraft ? (
                          <>
                            <View style={styles.importBentoDivider} />
                            <DocumentWorkoutImportButton
                              accessToken={accessToken}
                              onWorkoutDraftCreated={onVoiceWorkoutDraft}
                              source="create_modal"
                              style={styles.importBentoFillRow}
                              themeMode={themeMode}
                              variant="bento"
                            />
                          </>
                        ) : null}
                      </View>

                      {!saveToLibrary && onLogCardio ? (
                        <Pressable
                          accessibilityLabel="Start cardio"
                          accessibilityRole="button"
                          onPress={() => onLogCardio()}
                          style={({ pressed }) => [
                            styles.cardioBottomBtn,
                            pressed ? styles.cardioBottomBtnPressed : null,
                          ]}
                        >
                          <View style={styles.cardioBottomIcon} pointerEvents="none">
                            <Ionicons
                              color={styles.cardioAccent.color}
                              name="bicycle-outline"
                              size={20}
                            />
                          </View>
                          <View style={styles.cardioBottomCopy} pointerEvents="none">
                            <Text style={styles.cardioBottomTitle}>Cardio</Text>
                            <Text style={styles.cardioBottomSub}>
                              Start a stopwatch. We log it for you.
                            </Text>
                          </View>
                          <Ionicons
                            color={styles.cardioAccent.color}
                            name="chevron-forward"
                            size={16}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : (
                  <View style={styles.formShell}>
                    <Text style={[styles.title, isCompactPhone ? styles.titleCompact : null]}>
                      How do you want to start?
                    </Text>
                    {!showClipboardCard ? (
                      <Text style={[styles.subtitle, isCompactPhone ? styles.subtitleCompact : null]}>
                        Pick the easiest way. We&apos;ll build the workout for you.
                      </Text>
                    ) : null}

                    {showClipboardCard ? (
                      <View style={styles.clipboardCard}>
                        <View style={styles.clipboardSourceRow}>
                          <View style={styles.clipboardIconBox}>
                            <Ionicons color="#111111" name="link-outline" size={22} />
                          </View>
                          <View style={styles.clipboardCopy}>
                            <Text style={styles.clipboardEyebrow}>From your clipboard</Text>
                            <Text
                              ellipsizeMode="middle"
                              numberOfLines={1}
                              style={styles.clipboardUrl}
                            >
                              {clipboardUrlDisplay}
                            </Text>
                          </View>
                        </View>

                        <Pressable
                          onPress={handleImportClipboardUrl}
                          style={({ pressed }) => [
                            styles.primaryButton,
                            styles.clipboardImportButton,
                            pressed ? styles.primaryButtonPressed : null,
                          ]}
                        >
                          <View style={styles.buttonRow}>
                            <Ionicons color="#111111" name="download-outline" size={18} />
                            <Text
                              style={[
                                styles.primaryButtonText,
                                styles.clipboardImportButtonText,
                                isCompactPhone ? styles.primaryButtonTextCompact : null,
                              ]}
                            >
                              Import this workout
                            </Text>
                          </View>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          onPress={handlePasteDifferentLink}
                          style={({ pressed }) => [
                            styles.pasteDifferentButton,
                            pressed ? styles.footerActionPressed : null,
                          ]}
                        >
                          <Text style={styles.pasteDifferentText}>Paste a different link</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <View style={styles.formBlock}>
                        <View style={styles.inputShell}>
                          <View style={styles.inputIconWrap}>
                            <Ionicons color={accent} name="link-outline" size={18} />
                          </View>
                          <View style={styles.inputField}>
                            {!url ? (
                              <Text
                                numberOfLines={1}
                                pointerEvents="none"
                                style={styles.inputPlaceholder}
                              >
                                Paste TikTok or IG link...
                              </Text>
                            ) : null}
                            <TextInput
                              autoCapitalize="none"
                              autoCorrect={false}
                              editable
                              keyboardType="url"
                              onChangeText={setUrl}
                              placeholder=""
                              placeholderTextColor="transparent"
                              style={styles.input}
                              textAlignVertical="center"
                              value={url}
                            />
                          </View>
                          <Pressable
                            accessibilityRole="button"
                            onPress={handlePasteFromClipboard}
                            style={({ pressed }) => [
                              styles.inlinePasteButton,
                              pressed ? styles.inlinePasteButtonPressed : null,
                            ]}
                          >
                            <Text style={styles.inlinePasteText}>Paste</Text>
                          </Pressable>
                        </View>

                        <Pressable
                          disabled={!trimmedUrl}
                          onPress={() => onSubmit(trimmedUrl)}
                          style={({ pressed }) => [
                            styles.primaryButton,
                            !trimmedUrl && styles.primaryButtonDisabled,
                            pressed ? styles.primaryButtonPressed : null,
                          ]}
                        >
                          <View style={styles.buttonRow}>
                            <Ionicons color="#111111" name="download-outline" size={18} />
                            <Text
                              style={[
                                styles.primaryButtonText,
                                isCompactPhone ? styles.primaryButtonTextCompact : null,
                              ]}
                            >
                              Import workout
                            </Text>
                            <Ionicons color="#111111" name="arrow-forward" size={18} />
                          </View>
                        </Pressable>
                      </View>
                    )}

                    <View style={styles.optionList}>
                      {showVoiceOption ? (
                        <VoiceWorkoutButton
                          source="create_modal"
                          accessToken={accessToken as string}
                          onWorkoutDraftCreated={onVoiceWorkoutDraft!}
                          themeMode={themeMode}
                          variant="card"
                          label="Voice"
                          labelStyle={styles.optionTitle}
                          sublabel="Just say it"
                          sublabelStyle={styles.optionSubtitle}
                          iconWrapStyle={styles.optionIconCircle}
                          style={styles.optionRowCard}
                        />
                      ) : null}

                      <Pressable
                        accessibilityLabel={saveToLibrary ? "Build manually and save" : "Start a manual workout"}
                        accessibilityRole="button"
                        onPress={
                          saveToLibrary && onBuildForLater
                            ? onBuildForLater
                            : onCreateManual
                        }
                        style={({ pressed }) => [
                          styles.optionRowCard,
                          styles.optionRowPressable,
                          pressed ? styles.optionRowPressed : null,
                        ]}
                      >
                        <View style={styles.optionIconCircle}>
                          <Ionicons
                            color={accent}
                            name={saveToLibrary ? "create-outline" : "play-outline"}
                            size={22}
                          />
                        </View>
                        <View style={styles.optionRowCopy}>
                          <Text style={styles.optionTitle}>Manual</Text>
                          <Text style={styles.optionSubtitle}>
                            {saveToLibrary ? "Build & save" : "Log live"}
                          </Text>
                        </View>
                        <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={18} />
                      </Pressable>

                    </View>

                    {showVoiceOption && onVoiceWorkoutDraft ? (
                      <DocumentWorkoutImportButton
                        accessToken={accessToken as string}
                        onWorkoutDraftCreated={onVoiceWorkoutDraft}
                        source="create_modal"
                        style={styles.documentImportButton}
                        themeMode={themeMode}
                      />
                    ) : null}

                    {!saveToLibrary && onLogCardio ? (
                      <Pressable
                        accessibilityLabel="Start cardio"
                        accessibilityRole="button"
                        onPress={() => onLogCardio()}
                        style={({ pressed }) => [
                          styles.cardioBottomBtn,
                          styles.cardioBottomBtnSpaced,
                          pressed ? styles.cardioBottomBtnPressed : null,
                        ]}
                      >
                        <View style={styles.cardioBottomIcon} pointerEvents="none">
                          <Ionicons
                            color={styles.cardioAccent.color}
                            name="bicycle-outline"
                            size={20}
                          />
                        </View>
                        <View style={styles.cardioBottomCopy} pointerEvents="none">
                          <Text style={styles.cardioBottomTitle}>Cardio</Text>
                          <Text style={styles.cardioBottomSub}>
                            Start a stopwatch. We log it for you.
                          </Text>
                        </View>
                        <Ionicons
                          color={styles.cardioAccent.color}
                          name="chevron-forward"
                          size={16}
                        />
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </>
            ) : null}

            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorTitle}>Import failed</Text>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {hasImportedWorkout ? (
              <View style={styles.previewCard}>
                {effectiveJob?.thumbnail_url ? (
                  <View style={styles.previewThumbnailWrap}>
                    <Image
                      accessibilityIgnoresInvertColors
                      key={`import-thumb:${effectiveJob?.id}:${effectiveJob?.updated_at ?? ""}:${effectiveJob.thumbnail_url}`}
                      source={{ uri: effectiveJob.thumbnail_url }}
                      style={styles.previewThumbnail}
                      resizeMode="cover"
                    />
                  </View>
                ) : null}
                
                <Text
                  ellipsizeMode="tail"
                  numberOfLines={2}
                  style={styles.previewTitle}
                >
                  {routine?.title}
                </Text>
                <Text
                  ellipsizeMode="tail"
                  numberOfLines={2}
                  style={styles.previewDescription}
                >
                  {routine?.description}
                </Text>
                
                {creatorHandle ? (
                  <View style={styles.previewTags}>
                    <View style={styles.previewChip}>
                      <Ionicons
                        color={theme.colors.primary}
                        name="person-circle-outline"
                        size={14}
                      />
                      <Text
                        ellipsizeMode="tail"
                        numberOfLines={1}
                        style={styles.previewChipText}
                      >
                        {creatorHandle}
                      </Text>
                    </View>
                  </View>
                ) : null}

                <View style={styles.previewActionColumn}>
                  {!isPickingDate ? (
                    <>
                      {saveToLibrary ? (
                        <Pressable
                          disabled={isScheduling || isSaving}
                          onPress={onSaveImported}
                          style={[
                            styles.secondaryAction,
                            isScheduling || isSaving ? styles.actionDisabled : null,
                          ]}
                        >
                          {isSaving ? (
                            <>
                              <ActivityIndicator
                                color={theme.colors.surface}
                                size="small"
                              />
                              <Text style={styles.secondaryActionText}>Saving...</Text>
                            </>
                          ) : (
                            <>
                              <Ionicons
                                color={theme.colors.surface}
                                name="bookmark"
                                size={16}
                              />
                              <Text style={styles.secondaryActionText}>Save to library</Text>
                            </>
                          )}
                        </Pressable>
                      ) : (
                        <Pressable
                          disabled={isScheduling || isSaving}
                          onPress={onStartImported}
                          style={[
                            styles.secondaryAction,
                            isScheduling || isSaving ? styles.actionDisabled : null,
                          ]}
                        >
                          <Text style={styles.secondaryActionText}>Start Workout</Text>
                        </Pressable>
                      )}

                      <Pressable
                        disabled={isScheduling || isSaving}
                        onPress={handleBeginScheduling}
                        style={[
                          styles.tertiaryAction,
                          isScheduling || isSaving ? styles.actionDisabled : null,
                        ]}
                      >
                        <View style={styles.buttonRow}>
                          <Ionicons
                            color={theme.colors.primary}
                            name="calendar-outline"
                            size={16}
                          />
                          <Text style={styles.tertiaryActionText}>Schedule Workout</Text>
                        </View>
                      </Pressable>

                      {!saveToLibrary ? (
                        <Pressable
                          disabled={isScheduling || isSaving}
                          onPress={onSaveImported}
                          style={[
                            styles.tertiaryAction,
                            isScheduling || isSaving ? styles.actionDisabled : null,
                          ]}
                        >
                          {isSaving ? (
                            <View style={styles.buttonRow}>
                              <ActivityIndicator
                                color={theme.colors.primary}
                                size="small"
                              />
                              <Text style={styles.tertiaryActionText}>Saving...</Text>
                            </View>
                          ) : (
                            <View style={styles.buttonRow}>
                              <Ionicons
                                color={theme.colors.primary}
                                name="bookmark-outline"
                                size={16}
                              />
                              <Text style={styles.tertiaryActionText}>Save for Later</Text>
                            </View>
                          )}
                        </Pressable>
                      ) : null}
                    </>
                  ) : (
                    <View style={styles.schedulerBlock}>
                      <View style={styles.schedulerHeader}>
                        <Text style={styles.schedulerEyebrow}>Pick a day</Text>
                        <Text style={styles.schedulerSelectedText}>
                          {readableSelectedDate}
                        </Text>
                      </View>

                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.dayStripContent}
                      >
                        {upcomingDates.map((date) => {
                          const iso = toIsoDate(date);
                          const isSelected = activeSelectedDate === iso;
                          return (
                            <Pressable
                              key={iso}
                              onPress={() => setSelectedDate(iso)}
                              style={[
                                styles.dayPill,
                                isSelected ? styles.dayPillSelected : null,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.dayPillLabel,
                                  isSelected ? styles.dayPillLabelSelected : null,
                                ]}
                              >
                                {DAY_LABELS[date.getDay()].toUpperCase()}
                              </Text>
                              <Text
                                style={[
                                  styles.dayPillNumber,
                                  isSelected ? styles.dayPillNumberSelected : null,
                                ]}
                              >
                                {date.getDate()}
                              </Text>
                              <Text
                                style={[
                                  styles.dayPillMonth,
                                  isSelected ? styles.dayPillMonthSelected : null,
                                ]}
                              >
                                {MONTH_LABELS[date.getMonth()]}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>

                      <ScheduleTimePicker
                        value={scheduledTimeMinutes}
                        onChange={setScheduledTimeMinutes}
                        themeMode={themeMode}
                      />

                      <Pressable
                        disabled={!activeSelectedDate || isScheduling}
                        onPress={handleConfirmSchedule}
                        style={[
                          styles.secondaryAction,
                          (!activeSelectedDate || isScheduling)
                            ? styles.actionDisabled
                            : null,
                        ]}
                      >
                        {isScheduling ? (
                          <>
                            <ActivityIndicator
                              color={theme.colors.surface}
                              size="small"
                            />
                            <Text style={styles.secondaryActionText}>Scheduling...</Text>
                          </>
                        ) : (
                          <>
                            <Ionicons
                              color={theme.colors.surface}
                              name="calendar"
                              size={16}
                            />
                            <Text
                              numberOfLines={2}
                              style={styles.secondaryActionText}
                            >
                              {scheduleConfirmLabel}
                            </Text>
                          </>
                        )}
                      </Pressable>

                      <Pressable
                        disabled={isScheduling}
                        onPress={handleCancelScheduling}
                        style={styles.schedulerCancel}
                      >
                        <Text style={styles.schedulerCancelText}>Back</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              </View>
            ) : null}

          </ScrollView>
          </View>
        </View>
      </View>
      {showVoiceOption && onVoiceWorkoutDraft && onStartGeneratedToday ? (
        <VoiceWorkoutButton
          accessToken={accessToken as string}
          hideTrigger
          onOpenChange={setVoiceSheetOpen}
          onWorkoutDraftCreated={onVoiceWorkoutDraft}
          open={voiceSheetOpen}
          sheetPresentation="compact"
          source="create_modal"
          themeMode={themeMode}
        />
      ) : null}
    </FitFoModal>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => {
  const isDark = theme.mode === "dark";
  const previewSurface = isDark ? "#000000" : theme.colors.surface;
  const previewTextPrimary = theme.colors.textPrimary;
  const previewTextSecondary = theme.colors.textSecondary;
  const previewTextMuted = theme.colors.textMuted;
  const previewChipBg = theme.colors.surfaceMuted;
  const previewDaySurface = isDark
    ? theme.colors.surfaceMuted
    : theme.colors.surface;
  const previewDayBorder = theme.colors.borderSoft;

  return StyleSheet.create({
    pageRoot: {
      flex: 1,
      backgroundColor: theme.mode === "dark" ? "#000000" : theme.colors.background,
    },
    pageRootFlex: {
      flex: 1,
    },
    sheetOverlay: {
      flex: 1,
    },
    sheetBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.52)",
    },
    createSheetRoot: {
      backgroundColor: theme.mode === "dark" ? "#1A1A1A" : theme.colors.surface,
      borderTopLeftRadius: 32,
      borderTopRightRadius: 32,
      flex: 1,
      overflow: "hidden",
    },
    sheetHandle: {
      alignSelf: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.18)"
          : theme.colors.borderSoft,
      borderRadius: 999,
      height: 5,
      marginBottom: 10,
      marginTop: 12,
      width: 44,
    },
    createSheetContent: {
      flexGrow: 1,
      gap: 4,
      paddingBottom: 8,
      paddingHorizontal: 20,
      paddingTop: 8,
    },
    createWorkoutHeroLayout: {
      // Grow to fill short sheets, but don't flex-shrink — that clipped Cardio
      // under a tall Push preview. Natural height lets the ScrollView scroll.
      flexGrow: 1,
      width: "100%",
    },
    pageSafeArea: {
      flex: 1,
    },
    pageHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 14,
    },
    headerCloseButton: {
      height: 38,
      width: 38,
      borderRadius: 19,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    headerCloseButtonPressed: {
      opacity: 0.7,
    },
    headerTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      fontFamily: F.bold,
      letterSpacing: -0.3,
    },
    headerSpacer: {
      width: 38,
    },
    cardScroll: {
      width: "100%",
      flex: 1,
    },
    cardContent: {
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 48,
    },
    cardContentHero: {
      flexGrow: 1,
    },
    scheduleRow: {
      alignItems: "center",
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 20,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      marginBottom: 14,
      paddingHorizontal: 14,
      paddingVertical: 14,
      ...theme.shadows.softCard,
    },
    scheduleRowPressed: {
      opacity: 0.82,
    },
    scheduleIconWrap: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
      borderRadius: 12,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    scheduleCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    scheduleTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      letterSpacing: -0.2,
    },
    scheduleSub: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 13,
    },
    formShell: {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderSoft,
      borderRadius: 22,
      borderWidth: 1,
      gap: 16,
      paddingHorizontal: 16,
      paddingVertical: 18,
      ...theme.shadows.softCard,
    },
    createWorkoutAltActions: {
      // Size to content — do not flex-shrink under a tall Push card.
      flexGrow: 0,
      flexShrink: 0,
      marginTop: 10,
      paddingBottom: 4,
      gap: 10,
    },
    cardioAccent: {
      color: theme.mode === "dark" ? "#2DD4BF" : "#0F766E",
    },
    cardioBottomBtn: {
      alignItems: "center",
      alignSelf: "stretch",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(45, 212, 191, 0.12)"
          : "rgba(13, 148, 136, 0.10)",
      borderColor:
        theme.mode === "dark"
          ? "rgba(45, 212, 191, 0.34)"
          : "rgba(13, 148, 136, 0.28)",
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 58,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    cardioBottomBtnSpaced: {
      marginTop: 12,
    },
    cardioBottomBtnPressed: {
      opacity: 0.88,
      transform: [{ scale: 0.985 }],
    },
    cardioBottomIcon: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(45, 212, 191, 0.16)"
          : "rgba(13, 148, 136, 0.14)",
      borderRadius: 12,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    cardioBottomCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    cardioBottomTitle: {
      color: theme.mode === "dark" ? "#5EEAD4" : "#0F766E",
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.15,
    },
    cardioBottomSub: {
      color:
        theme.mode === "dark"
          ? "rgba(153, 246, 228, 0.72)"
          : "rgba(15, 118, 110, 0.78)",
      fontFamily: F.medium,
      fontSize: 12,
      letterSpacing: -0.05,
    },
    documentImportButton: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.05)" : theme.colors.surfaceMuted,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : theme.colors.borderSoft,
      borderRadius: 16,
      borderStyle: "solid",
      borderWidth: 1,
      gap: 12,
      marginTop: 12,
      minHeight: 68,
      paddingHorizontal: 16,
    },
    importCompactFooter: {
      borderTopColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      borderTopWidth: 1,
      gap: 14,
      marginTop: 28,
      paddingTop: 22,
    },
    importCompactHeader: {
      gap: 6,
    },
    importCompactTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 15,
      letterSpacing: -0.3,
      lineHeight: 19,
    },
    importCompactSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      letterSpacing: -0.05,
      lineHeight: 16,
    },
    importCompactPrimary: {
      minHeight: 48,
    },
    importMinimalInput: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      minHeight: 50,
      paddingHorizontal: 14,
    },
    importMinimalInputField: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: F.medium,
      fontSize: 14,
      letterSpacing: -0.1,
      minHeight: 20,
      paddingVertical: 0,
    },
    importMinimalPasteButton: {
      flexShrink: 0,
      paddingVertical: 4,
    },
    importMinimalPasteButtonPressed: {
      opacity: 0.7,
    },
    importMinimalPasteLabel: {
      color: theme.colors.primary,
      fontFamily: F.bold,
      fontSize: 13,
      letterSpacing: -0.1,
    },
    importMinimalPrimary: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 12,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 16,
    },
    importMinimalPrimaryDisabled: {
      opacity: 0.45,
    },
    importMinimalPrimaryPressed: {
      opacity: 0.88,
    },
    importMinimalPrimaryText: {
      color: "#111111",
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.15,
    },
    importBentoShell: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.04)" : theme.colors.surfaceMuted,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      overflow: "hidden",
    },
    importBentoFillRow: {
      flex: 1,
    },
    importBentoRowCell: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 12,
      justifyContent: "center",
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    importBentoRowIcon: {
      flexShrink: 0,
    },
    importBentoRowCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    importBentoDivider: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      height: StyleSheet.hairlineWidth,
      width: "100%",
    },
    importBentoSplitRow: {
      flex: 1,
      flexDirection: "row",
    },
    importBentoSplitCell: {
      alignItems: "center",
      alignSelf: "stretch",
      flex: 1,
      flexDirection: "row",
      gap: 10,
      justifyContent: "center",
      minHeight: 56,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    importBentoSplitCellFull: {
      flex: 1,
    },
    importBentoSplitCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    importBentoVerticalDivider: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      width: StyleSheet.hairlineWidth,
    },
    importBentoPressed: {
      backgroundColor:
        theme.mode === "dark" ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.04)",
    },
    importBentoTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: -0.15,
    },
    importBentoTitleRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
    },
    importBentoSub: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 12,
      letterSpacing: -0.05,
      lineHeight: 16,
    },
    importMinimalTextAction: {
      paddingVertical: 6,
    },
    importMinimalTextActionPressed: {
      opacity: 0.7,
    },
    importMinimalTextActionLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 14,
      letterSpacing: -0.1,
    },
    importMinimalClipboard: {
      gap: 10,
    },
    importMinimalClipboardLabel: {
      color: theme.colors.textMuted,
      fontFamily: F.medium,
      fontSize: 13,
      letterSpacing: 0.2,
      textTransform: "uppercase",
    },
    importMinimalClipboardUrl: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      letterSpacing: -0.1,
      lineHeight: 22,
    },
    cardContentCompact: {
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 40,
    },
    cardContentCompiling: {
      flexGrow: 1,
      justifyContent: "center",
      paddingTop: 0,
    },
    title: {
      color: theme.colors.textPrimary,
      fontSize: 26,
      lineHeight: 32,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.5,
      paddingRight: 36,
    },
    titleCompact: {
      fontSize: 24,
      lineHeight: 30,
    },
    subtitle: {
      marginTop: 4,
      color: theme.colors.textMuted,
      fontSize: 14,
      lineHeight: 20,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
      paddingRight: 36,
    },
    subtitleCompact: {
      fontSize: 14,
      lineHeight: 20,
    },
    secondarySectionEyebrow: {
      color: theme.colors.textMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.2,
      textTransform: "uppercase",
      marginTop: 2,
    },
    communityJoinCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "#141414" : theme.colors.surfaceMuted,
    },
    communityJoinCardPressed: {
      opacity: 0.85,
    },
    communityJoinIcon: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.2)"
          : "rgba(255, 111, 34, 0.14)",
    },
    communityJoinCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    communityJoinEyebrow: {
      color: theme.colors.primary,
      fontSize: 10.5,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1,
      textTransform: "uppercase",
    },
    communityJoinTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.3,
    },
    communityJoinSub: {
      color: theme.colors.textSecondary,
      fontSize: 12.5,
      lineHeight: 16,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    importSectionHeader: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
    },
    importSectionTitleBlock: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    importHeaderVoiceButton: {
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
      borderRadius: 12,
      borderWidth: 0,
      flexShrink: 0,
      height: 44,
      marginTop: 2,
      width: 44,
    },
    importHeaderIconButton: {
      flexShrink: 0,
    },
    importHeaderIconButtonPressed: {
      opacity: 0.82,
    },
    importSectionTitle: {
      color: theme.colors.textPrimary,
      fontSize: 18,
      lineHeight: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.35,
    },
    importSectionSubtitle: {
      color: theme.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    clipboardCard: {
      marginTop: 28,
      borderRadius: 22,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.24)"
          : "rgba(255, 111, 34, 0.28)",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.11)"
          : "rgba(255, 111, 34, 0.1)",
      padding: 18,
      gap: 16,
    },
    clipboardSourceRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    clipboardIconBox: {
      width: 52,
      height: 52,
      borderRadius: 16,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    clipboardCopy: {
      flex: 1,
      minWidth: 0,
    },
    clipboardEyebrow: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 13,
      fontWeight: "800",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    clipboardUrl: {
      color: theme.colors.textPrimary,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
      lineHeight: 20,
    },
    clipboardImportButton: {
      minHeight: 58,
    },
    clipboardImportButtonText: {
      color: "#111111",
    },
    pasteDifferentButton: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 28,
    },
    pasteDifferentText: {
      color: theme.colors.textSecondary,
      fontFamily: "Satoshi-Bold",
      fontSize: 13,
      fontWeight: "800",
    },
    formBlock: {
      gap: 14,
    },
    formBlockCompact: {
      gap: 12,
    },
    inputIconWrap: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.10)",
      borderRadius: 10,
      height: 36,
      justifyContent: "center",
      width: 36,
    },
    inputShell: {
      minHeight: 62,
      borderRadius: 16,
      backgroundColor:
        theme.mode === "dark" ? "#141414" : theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
    },
    inputField: {
      flex: 1,
      justifyContent: "center",
      minHeight: 20,
      position: "relative",
    },
    inputPlaceholder: {
      color: theme.colors.textMuted,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      letterSpacing: -0.1,
      left: 0,
      position: "absolute",
      right: 0,
    },
    input: {
      color: theme.colors.textPrimary,
      flex: 1,
      fontFamily: "Satoshi-Medium",
      fontSize: 15,
      fontWeight: "500",
      letterSpacing: -0.1,
      minHeight: 20,
      paddingVertical: 0,
    },
    inlinePasteButton: {
      alignItems: "center",
      flexShrink: 0,
      justifyContent: "center",
      minHeight: 38,
      paddingHorizontal: 4,
    },
    inlinePasteButtonPressed: {
      opacity: 0.7,
    },
    inlinePasteText: {
      color: theme.colors.primary,
      fontFamily: "Satoshi-Bold",
      fontSize: 13,
      fontWeight: "800",
      letterSpacing: 0.2,
    },
    primaryButton: {
      minHeight: 58,
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    primaryButtonDisabled: {
      opacity: 0.55,
    },
    primaryButtonPressed: {
      opacity: 0.88,
    },
    buttonRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    primaryButtonText: {
      color: "#111111",
      fontSize: 15,
      lineHeight: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.15,
    },
    primaryButtonTextCompact: {
      fontSize: 15,
    },
    orDividerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 24,
      marginBottom: 2,
    },
    orDividerLine: {
      flex: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.06)"
          : theme.colors.borderSoft,
    },
    orDividerText: {
      color:
        theme.mode === "dark"
          ? "rgba(142, 142, 147, 0.72)"
          : theme.colors.textMuted,
      fontFamily: "Satoshi-Bold",
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 1.5,
      textTransform: "uppercase",
    },
    optionList: {
      gap: 10,
    },
    optionRowCard: {
      width: "100%",
    },
    optionRowPressable: {
      alignItems: "center",
      backgroundColor:
        theme.mode === "dark" ? "#141414" : theme.colors.surfaceMuted,
      borderColor: theme.colors.borderSoft,
      borderRadius: 18,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 72,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    optionRowPressed: {
      opacity: 0.82,
    },
    optionRowCopy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    optionGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
      marginTop: 12,
    },
    optionCard: {
      flexBasis: "47%",
      flexGrow: 1,
      minWidth: 0,
      minHeight: 132,
      borderRadius: 20,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.07)"
          : theme.colors.borderSoft,
      backgroundColor:
        theme.mode === "dark" ? "#161616" : theme.colors.surface,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 18,
      ...theme.shadows.softCard,
    },
    optionCardPressed: {
      opacity: 0.82,
    },
    optionIconCircle: {
      width: 44,
      height: 44,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 111, 34, 0.14)"
          : "rgba(71, 88, 240, 0.08)",
    },
    optionTitle: {
      color: theme.colors.textPrimary,
      fontFamily: F.medium,
      fontSize: 15,
      textAlign: "left",
    },
    optionSubtitle: {
      color: theme.colors.textMuted,
      fontFamily: F.regular,
      fontSize: 12,
      textAlign: "left",
      marginTop: 0,
    },
    footerSection: {
      marginTop: 16,
    },
    footerTopDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(255, 255, 255, 0.08)"
          : theme.colors.borderSoft,
      marginBottom: 14,
    },
    footerActions: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 8,
    },
    footerAction: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "flex-start",
      gap: 8,
      paddingVertical: 2,
    },
    footerActionDisabled: {
      opacity: 0.58,
    },
    footerActionPressed: {
      opacity: 0.7,
    },
    footerActionText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    footerActionSubtext: {
      marginTop: 1,
      color: theme.colors.textMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    footerActionCopy: {
      flex: 1,
      minWidth: 0,
      alignItems: "flex-start",
    },
    footerActionIcon: {
      marginTop: 1,
    },
    footerActionTextCompact: {
      fontSize: 13,
      lineHeight: 16,
    },
    footerDivider: {
      width: StyleSheet.hairlineWidth,
      height: 24,
      backgroundColor: theme.colors.borderSoft,
    },
    compilingBlock: {
      alignItems: "center",
      gap: 16,
    },
    compilingTitle: {
      color: theme.colors.textPrimary,
      fontSize: 24,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.6,
      textAlign: "center",
    },
    compilingDescription: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
      textAlign: "center",
      marginTop: -8,
    },
    compilingProgress: {
      width: "100%",
      gap: 10,
      marginTop: 8,
    },
    slowImportCard: {
      width: "100%",
      marginTop: 16,
      borderRadius: 18,
      backgroundColor: theme.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.colors.borderSoft,
      padding: 16,
      gap: 10,
    },
    slowImportTitle: {
      color: theme.colors.textPrimary,
      fontSize: 16,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -0.2,
    },
    slowImportBody: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    slowImportCheckRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 4,
    },
    slowImportCheckbox: {
      width: 20,
      height: 20,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.colors.border,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center",
    },
    slowImportCheckboxOn: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    slowImportCheckLabel: {
      flex: 1,
      color: theme.colors.textPrimary,
      fontSize: 13,
      fontFamily: "Satoshi-Medium",
      fontWeight: "500",
    },
    slowImportActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 4,
    },
    slowImportSecondary: {
      flex: 1,
      minHeight: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: theme.colors.border,
    },
    slowImportSecondaryPressed: {
      opacity: 0.7,
    },
    slowImportSecondaryText: {
      color: theme.colors.textPrimary,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    slowImportPrimary: {
      flex: 1,
      minHeight: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.colors.primary,
    },
    slowImportPrimaryPressed: {
      opacity: 0.85,
    },
    slowImportPrimaryText: {
      color: theme.colors.surface,
      fontSize: 14,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    statusCard: {
      marginTop: 18,
      borderRadius: 20,
      backgroundColor: theme.colors.surfaceMuted,
      padding: 16,
      gap: 10,
    },
    statusHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    statusLabel: {
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      textTransform: "uppercase",
      letterSpacing: 1,
    },
    statusPercent: {
      color: theme.colors.textMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    progressTrack: {
      height: 10,
      borderRadius: 999,
      backgroundColor: theme.colors.track,
      overflow: "hidden",
    },
    progressFill: {
      height: "100%",
      borderRadius: 999,
      backgroundColor: theme.colors.primary,
    },
    statusText: {
      color: theme.colors.textSecondary,
      fontFamily: F.medium,
      fontSize: 14,
      lineHeight: 20,
    },
    errorCard: {
      marginTop: 18,
      borderRadius: 16,
      backgroundColor:
        theme.mode === "dark"
          ? "rgba(127, 29, 29, 0.35)"
          : theme.colors.errorSoft,
      borderWidth: 1,
      borderColor:
        theme.mode === "dark"
          ? "rgba(248, 113, 113, 0.24)"
          : "transparent",
      padding: 14,
      gap: 6,
    },
    errorTitle: {
      color: theme.colors.error,
      fontSize: 14,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      textTransform: "uppercase",
      letterSpacing: 1.2,
    },
    errorText: {
      color: theme.colors.error,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 23,
    },
    previewCard: {
      marginTop: 18,
      borderRadius: 24,
      backgroundColor: previewSurface,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark
        ? "rgba(255, 255, 255, 0.1)"
        : "rgba(0, 0, 0, 0.08)",
      padding: 16,
      gap: 8,
      ...theme.shadows.softCard,
    },
    // Wrap the thumbnail in its own clipped container so we can keep the
    // outer card's padding while the image bleeds to the rounded edge.
    // Negative margins on the wrap pull it flush to the card's inner walls
    // and the explicit aspect ratio keeps portrait reels from squishing
    // landscape thumbnails.
    previewThumbnailWrap: {
      marginTop: -4,
      marginHorizontal: -4,
      marginBottom: 4,
      borderRadius: 18,
      overflow: "hidden",
      backgroundColor:
        theme.mode === "dark" ? theme.colors.surface : theme.colors.surfaceMuted,
      aspectRatio: 16 / 9,
      maxHeight: 220,
    },
    previewThumbnail: {
      width: "100%",
      height: "100%",
    },
    previewHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 10,
    },
    previewEyebrow: {
      color: theme.colors.primary,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    previewTitle: {
      color: previewTextPrimary,
      fontSize: 24,
      lineHeight: 29,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
      letterSpacing: -1,
    },
    previewDescription: {
      color: previewTextSecondary,
      fontFamily: F.medium,
      fontSize: 15,
      lineHeight: 21,
    },
    previewAiNote: {
      color: previewTextMuted,
      fontSize: 12,
      lineHeight: 16,
      fontStyle: "italic",
    },
    previewTags: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    previewChip: {
      maxWidth: "100%",
      borderRadius: 999,
      backgroundColor: previewChipBg,
      paddingHorizontal: 12,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    previewChipText: {
      flexShrink: 1,
      color: theme.colors.primary,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    previewActionColumn: {
      gap: 8,
      marginTop: 4,
    },
    secondaryAction: {
      alignItems: "center",
      backgroundColor: theme.colors.primary,
      borderRadius: 999,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    secondaryActionText: {
      color: theme.colors.surface,
      flexShrink: 1,
      fontFamily: "Satoshi-Bold",
      fontSize: 15,
      fontWeight: "800",
      lineHeight: 20,
      textAlign: "center",
    },
    tertiaryAction: {
      minHeight: 46,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.colors.primary,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: previewSurface,
    },
    tertiaryActionText: {
      color: theme.colors.primary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    actionDisabled: {
      opacity: 0.55,
    },
    schedulerBlock: {
      gap: 12,
    },
    schedulerHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-end",
    },
    schedulerEyebrow: {
      color: previewTextMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.4,
      textTransform: "uppercase",
    },
    schedulerSelectedText: {
      color: previewTextPrimary,
      fontSize: 15,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayStripContent: {
      gap: 8,
      paddingVertical: 4,
      paddingRight: 8,
    },
    dayPill: {
      minWidth: 62,
      borderRadius: 18,
      paddingVertical: 10,
      paddingHorizontal: 10,
      alignItems: "center",
      backgroundColor: previewDaySurface,
      borderWidth: 1,
      borderColor: previewDayBorder,
    },
    dayPillSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    dayPillLabel: {
      color: previewTextMuted,
      fontSize: 10,
      fontFamily: "Satoshi-Black",
      fontWeight: "900",
      letterSpacing: 1.1,
    },
    dayPillLabelSelected: {
      color: theme.colors.surface,
    },
    dayPillNumber: {
      marginTop: 2,
      color: previewTextPrimary,
      fontSize: 20,
      fontFamily: "Satoshi-Bold",
      fontWeight: "800",
    },
    dayPillNumberSelected: {
      color: theme.colors.surface,
    },
    dayPillMonth: {
      marginTop: 2,
      color: previewTextMuted,
      fontSize: 11,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
    dayPillMonthSelected: {
      color: theme.colors.surface,
    },
    schedulerCancel: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 6,
    },
    schedulerCancelText: {
      color: previewTextMuted,
      fontSize: 13,
      fontFamily: "Satoshi-Bold",
      fontWeight: "700",
    },
  });
};
