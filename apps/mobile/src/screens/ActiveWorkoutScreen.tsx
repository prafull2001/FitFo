import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  } from "react";
import {
  AppState,
  Linking,
  Platform,
  View,
  StyleSheet,
  Pressable,
  Alert,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { usePostHog } from "posthog-react-native";
import { Text } from "../components/LocalizedText";
import { useScreenTopInset } from "../lib/appInsets";

import CoachSheet from "../components/CoachSheet";
import { useHardwareBackHandler } from "../hooks/useHardwareBackHandler";
import { useWallClockTick } from "../hooks/useWallClockTick";
import { monotonicNowMs, monotonicToWallMs } from "../lib/monotonicClock";
import { useEntitlements } from "../context/EntitlementsContext";
import { canAddWorkoutExercise } from "../lib/freemium";
import type { CoachChatMessage } from "../types";
import { ExercisePickerSheet } from "../components/ExercisePickerSheet";
import { F } from "../lib/fonts";
import {
  DEFAULT_REST_BETWEEN_SETS_SEC,
  formatExerciseDurationSeconds,
  formatWeightForLiftHint,
} from "../lib/fitfo";
import {
  countLoggedSetsInSession,
  activeExerciseLogDigest,
  adoptParentPreservingLocalDrafts,
  mergeLoggedSetState,
  shouldAcceptParentExerciseSnapshot,
} from "../lib/activeSessionStorage";
import { getWorkoutElapsedSeconds } from "../lib/workoutTimer";
import { LiveWorkoutActivity } from "../lib/liveWorkoutActivity";
import { deriveLiveWorkoutProgress } from "../lib/liveWorkoutProgress";
import { hapticSelection, hapticSetLogged } from "../lib/haptics";
import { validateLoggedLiftWeight } from "../lib/liftWeightLimits";
import {
  pickExerciseMachinePhotoFromCamera,
} from "../lib/pickExerciseMachinePhoto";
import {
  formatScannedWeightForDisplay,
  scanWeightFromPhoto,
} from "../lib/weightPhotoScan";
import {
  cancelRestCompleteCue,
  scheduleRestCompleteCue,
} from "../lib/notifications";
import { darkColors, type ThemeMode } from "../theme";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  ActiveSetPreview,
  LiftLatestSetSnapshot,
  WorkoutExercise,
} from "../types";
import type { MeasurementUnitSystem, WeightUnit } from "../lib/measurementUnits";
import {
  convertLoggedWeightString,
  formatMetricNumber,
  lbsToKg,
  measurementSystemForWeightUnit,
  weightUnitForSystem,
} from "../lib/measurementUnits";
import type { WorkoutContext as ChatWorkoutContext } from "../lib/chat";
import {
  findCursor,
  buildStack,
  countProgress,
  deepCloneExercises,
  findPreviousSetCursor,
  applyExerciseJumpNavigation,
  applyExerciseSwap,
  applySetNavigation,
  createActiveExercisePreviewFromWorkoutExercise,
  inferSessionWeightUnitFromExercises,
  insertExercisesAfterIndex,
  remapCursorAfterExerciseReorder,
  resolveExerciseJumpCursor,
  resolveInsertAfterExerciseIndex,
  resolveExerciseViewCursor,
  formatClock,
  computeVolume,
  type Cursor,
} from "../components/workout/workoutUtils";
import {
  buildCoachWorkoutContext,
  summarizeLoggedSet,
} from "../lib/coachWorkoutContext";
import {
  appendCoachSetRecommendation,
  requestCoachSetRecommendation,
  resolveCoachSetRecommendationIntent,
} from "../lib/coachSetRecommendation";
import { matchCatalogExercise } from "../lib/exerciseSubstitutions";
import {
  formatSuggestedNextSetPreview,
  hasMeaningfulSuggestedNextSet,
  resolveSuggestedNextSetForWorkoutSet,
  type SuggestedNextSet,
} from "../lib/suggestedNextSet";
import { isBarbellExercise } from "../lib/warmUpCalculator";
import { WorkoutGroupPanel } from "../components/workout/WorkoutGroupPanel";
import { useWorkoutGroup } from "../hooks/useWorkoutGroup";
import WorkoutExerciseStrip from "../components/workout/WorkoutExerciseStrip";
import WorkoutSetCard from "../components/workout/WorkoutSetCard";
import WorkoutTopBar from "../components/workout/WorkoutTopBar";
import { ExerciseMachineScanModal } from "../components/ExerciseMachineScanModal";
import { ExerciseFormGuide } from "../components/workout/ExerciseFormGuide";
import WorkoutRestOverlay from "../components/workout/WorkoutRestOverlay";
import WorkoutRestInlineBar from "../components/workout/WorkoutRestInlineBar";
import {
  readHideFullScreenRestOverlay,
  setHideFullScreenRestOverlay as persistHideFullScreenRestOverlay,
} from "../lib/restOverlayPreference";
import {
  adjustRestEndAtMs,
  computeRestEndAtMs,
  computeRestRemainingSeconds,
  computeRestTotalSeconds,
  deriveRestStartedAtMs,
  isRestTimerActive,
  resolveRestNextCursorAfterLoggedSet,
  resolveRestSecondsAfterLoggedSet,
  resolveRestTimerNowMs,
  shiftRestTiming,
} from "../components/workout/workoutRestTimer";
import {
  fetchRestCoachTip,
  type RestCoachTipPayload,
} from "../lib/restCoachTip";
import WorkoutEditSheet from "../components/workout/WorkoutEditSheet";
import ExerciseOptionsSheet from "../components/workout/ExerciseOptionsSheet";
import WorkoutOverviewSheet from "../components/workout/WorkoutOverviewSheet";
import WorkoutSwapSheet from "../components/workout/WorkoutSwapSheet";
import WorkoutFinishModal from "../components/workout/WorkoutFinishModal";
import { WarmUpCalculatorSheet } from "../components/workout/WarmUpCalculatorSheet";
import { PlateCalculatorSheet } from "../components/workout/PlateCalculatorSheet";
import {
  addDislikedExercise,
  loadDislikedExercises,
} from "../lib/dislikedExercisesStorage";
import { reportDislikedExercise } from "../lib/api";
import {
  getContiguousSupersetGroup,
  getSupersetId,
} from "../lib/supersetUtils";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RestState {
  targetSeconds: number;
  startedAt: number;
  /** Wall-clock ms when this rest period ends (source of truth for countdown). */
  endAtMs: number;
  /** Monotonic id so each rest period remounts the overlay cleanly. */
  id: number;
  /** Next set/exercise pinned when rest starts so the overlay stays stable. */
  nextCursor: Cursor;
  /** Exercise name at rest start — detects mid-rest swaps. */
  nextExerciseNameAtRestStart: string;
}

interface ActiveWorkoutScreenProps {
  session: ActiveSessionPreview;
  onBack: () => void;
  onFinish: (
    session: ActiveSessionPreview,
    difficulty?: string | null,
    notes?: string | null,
  ) => void;
  /** Keeps the parent `activeSession` in sync while logging sets. */
  onSessionUpdate?: (exercises: ActiveExercisePreview[]) => void;
  /** Persists pause/resume timer state on the parent session. */
  onTimerStateChange?: (state: {
    workoutPausedAtWallMs: number | null;
    workoutPausedAccumulatorMs: number;
  }) => void;
  /** Keeps the phone and Watch rest countdown on the same absolute deadline. */
  onRestTimerChange?: (restEndAtMs: number | null) => void;
  /**
   * Immediate disk flush with the latest local exercises + timer — used when
   * the app backgrounds so a force-quit does not lose the last logged set.
   */
  onPersistFlush?: (state: {
    exercises: ActiveExercisePreview[];
    workoutPausedAtWallMs: number | null;
    workoutPausedAccumulatorMs: number;
  }) => void;
  onSetLogged?: (payload: { exerciseName: string; setIndex: number }) => void;
  /** Renames the in-progress workout (persisted on the parent session). */
  onRenameWorkout?: (title: string) => void;
  /** Cancels the session without saving a completed workout log. */
  onDiscard?: () => void;
  coachMessages: CoachChatMessage[];
  setCoachMessages: Dispatch<SetStateAction<CoachChatMessage[]>>;
  hubTourStep?: "active_scroll" | "finish_workout" | null;
  onHubTourFinishButtonMeasured?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  onHubTourListViewportMeasured?: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  onHubTourFinishButtonVisible?: () => void;
  themeMode?: ThemeMode;
  /**
   * The athlete's onboarding measurement-unit preference. Passed through to
   * the set card so the WEIGHT input shows kg or lb correctly. New sets the
   * athlete logs are stamped with the matching `weightUnit` so historical
   * reads remain in the unit they were recorded in.
   */
  unitSystem?: MeasurementUnitSystem;
  onUnitSystemChange?: (system: MeasurementUnitSystem) => void;
  resolveLastLiftLabel?: (exerciseName: string, setPositionOneBased: number) => string | null;
  resolveHistoricalLiftSetSnapshot?: (
    exerciseName: string,
    setPositionOneBased: number,
  ) => LiftLatestSetSnapshot | null;
  resolveExerciseLiftSummary?: (exerciseName: string) => {
    lastSessionLabel: string | null;
    personalRecordLabel: string | null;
  } | null;
  userId?: string | null;
  accessToken?: string | null;
  onOpenSuggestFeatures?: () => void;
  /** Opens the exercise catalog immediately (empty / manual start). */
  openExercisePickerOnMount?: boolean;
  onExercisePickerOpened?: () => void;
  /** Opens the finish-workout flow immediately (hub end workout). */
  openFinishOnMount?: boolean;
  onFinishOpened?: () => void;
  /** Opens the invite-friends sheet for a shared workout session. */
  onInviteFriends?: () => void;
  workoutGroupId?: string | null;
  /** Live Apple Watch heart rate mirrored into the active session UI. */
  watchHeartRateBpm?: number | null;
  /** Hide coach tip promos on the rest overlay (existing community members). */
  hideRestCoachPromo?: boolean;
}

// ─── Helper functions ─────────────────────────────────────────────────────────

function formatPreviousWeightText(
  snapshot: LiftLatestSetSnapshot | null,
  displayUnit: "lb" | "kg",
): string | null {
  if (snapshot?.weight_lbs == null || !(snapshot.weight_lbs > 0)) {
    return null;
  }
  if (displayUnit === "kg") {
    return formatMetricNumber(lbsToKg(snapshot.weight_lbs), 1);
  }
  return formatWeightForLiftHint(snapshot.weight_lbs);
}

function formatPreviousRepsText(
  snapshot: LiftLatestSetSnapshot | null,
): string | null {
  if (!snapshot) return null;
  if (snapshot.duration_sec != null && snapshot.duration_sec >= 0) {
    return formatExerciseDurationSeconds(snapshot.duration_sec);
  }
  if (snapshot.reps != null && snapshot.reps >= 0) {
    return String(snapshot.reps);
  }
  return null;
}

// ─── Main component ───────────────────────────────────────────────────────────

export function ActiveWorkoutScreen({
  session,
  onFinish,
  onBack,
  onSessionUpdate,
  onTimerStateChange,
  onRestTimerChange,
  onPersistFlush,
  onSetLogged,
  onRenameWorkout,
  onDiscard,
  coachMessages,
  setCoachMessages,
  themeMode,
  unitSystem = "imperial",
  onUnitSystemChange,
  resolveLastLiftLabel,
  resolveHistoricalLiftSetSnapshot,
  resolveExerciseLiftSummary,
  userId = null,
  accessToken = null,
  onOpenSuggestFeatures,
  openExercisePickerOnMount = false,
  onExercisePickerOpened,
  openFinishOnMount = false,
  onFinishOpened,
  onInviteFriends,
  workoutGroupId = null,
  watchHeartRateBpm = null,
  hideRestCoachPromo = false,
}: ActiveWorkoutScreenProps) {
  const posthog = usePostHog();
  const insets = useSafeAreaInsets();
  const { isPro, promptUpgrade } = useEntitlements();
  const coachDisplayName = "Coach";
  const topInset = useScreenTopInset(0);
  // Android edge-to-edge draws under the system nav bar (API 35+), so reserve
  // that strip here — otherwise the card's Log/Skip/Back buttons sit under the
  // gesture bar.
  const androidBottomInset = Platform.OS === "android" ? insets.bottom : 0;
  const [sessionWeightUnit, setSessionWeightUnit] = useState<WeightUnit>(() =>
    inferSessionWeightUnitFromExercises(
      session.exercises,
      weightUnitForSystem(unitSystem),
    ),
  );

  const handleWeightUnitSystemChange = useCallback(
    (next: MeasurementUnitSystem) => {
      const nextUnit = weightUnitForSystem(next);
      if (nextUnit === sessionWeightUnit) {
        onUnitSystemChange?.(next);
        return;
      }

      onUnitSystemChange?.(next);
      setSessionWeightUnit(nextUnit);

      setExercises((prev) => {
        const nextExercises = deepCloneExercises(prev);
        for (const exercise of nextExercises) {
          for (const set of exercise.sets) {
            if (set.completed || set.skipped) {
              continue;
            }
            const fromUnit = set.weightUnit ?? sessionWeightUnit;
            if (String(set.loggedWeight).trim()) {
              set.loggedWeight = convertLoggedWeightString(
                set.loggedWeight,
                fromUnit,
                nextUnit,
              );
            }
            set.weightUnit = nextUnit;
          }
        }
        return nextExercises;
      });
    },
    [onUnitSystemChange, sessionWeightUnit],
  );

  // ── Core state ──────────────────────────────────────────────────────────────
  const [formGuideTarget, setFormGuideTarget] = useState<{
    name: string;
    notes: string | null;
  } | null>(null);
  const [exercises, setExercises] = useState<ActiveExercisePreview[]>(() =>
    deepCloneExercises(session.exercises),
  );
  const canAddExercise = canAddWorkoutExercise(exercises.length, isPro);
  const handleExerciseLimitReached = useCallback(() => {
    promptUpgrade("exercise_limit");
  }, [promptUpgrade]);
  const [restState, setRestState] = useState<RestState | null>(null);
  /**
   * After a local rest write we publish to the parent session. The parent→local
   * sync effect must ignore that echo — otherwise it still sees the *previous*
   * restEndAtMs in the same commit and clears/recreates the overlay (timer
   * flicker + "Maximum update depth exceeded").
   */
  const skipParentRestSyncRef = useRef(false);
  const restPublishHydratedRef = useRef(false);
  const [restCoachTip, setRestCoachTip] = useState<RestCoachTipPayload | null>(null);
  const [hideFullScreenRestOverlay, setHideFullScreenRestOverlay] = useState(false);
  const [globalRestSeconds, setGlobalRestSeconds] = useState(
    DEFAULT_REST_BETWEEN_SETS_SEC,
  );
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(null);
  const [exerciseMenuExerciseId, setExerciseMenuExerciseId] = useState<string | null>(null);
  const [warmUpExerciseId, setWarmUpExerciseId] = useState<string | null>(null);
  const [swappingExerciseId, setSwappingExerciseId] = useState<string | null>(null);
  const [swapInitialQuery, setSwapInitialQuery] = useState<string | null>(null);
  const [showOverview, setShowOverview] = useState(false);
  const [isExercisePickerVisible, setIsExercisePickerVisible] = useState(false);
  const [showFinish, setShowFinish] = useState(false);
  /** Temporary chip jump — lets athletes preview any exercise without rewinding logged sets. */
  const [viewCursor, setViewCursor] = useState<Cursor | null>(null);
  const [dislikedExercises, setDislikedExercises] = useState<string[]>([]);
  const didAutoOpenExercisePickerRef = useRef(false);
  const [coachOpen, setCoachOpen] = useState(false);
  const [weightScanVisible, setWeightScanVisible] = useState(false);
  const [plateCalculatorVisible, setPlateCalculatorVisible] = useState(false);
  const [isPaused, setIsPaused] = useState(
    () => session.workoutPausedAtWallMs != null,
  );
  /** Wall-clock time at which the user pressed pause; null while running. */
  const [pausedAtWallMs, setPausedAtWallMs] = useState<number | null>(
    () => session.workoutPausedAtWallMs ?? null,
  );
  /**
   * Total milliseconds the workout has spent in the paused state. We subtract
   * this from `now - session.startedAt` so the elapsed clock cleanly resumes
   * from where the user paused without inventing a new "startedAt".
   */
  const [pausedAccumulatorMs, setPausedAccumulatorMs] = useState(
    () => session.workoutPausedAccumulatorMs ?? 0,
  );

  // 500ms tick: a 1000ms interval beats against the second boundary of
  // startedAt (JS timers fire late), making the seconds digit stutter — hold
  // two ticks, skip one. Half-second sampling keeps every displayed second.
  const workoutNowMs = useWallClockTick({
    intervalMs: 500,
    enabled: pausedAtWallMs == null,
    pinnedMs: pausedAtWallMs ?? undefined,
  });
  const elapsed = useMemo(
    () =>
      getWorkoutElapsedSeconds(
        {
          startedAt: session.startedAt,
          workoutPausedAtWallMs: pausedAtWallMs,
          workoutPausedAccumulatorMs: pausedAccumulatorMs,
        },
        workoutNowMs,
      ),
    [
      pausedAccumulatorMs,
      pausedAtWallMs,
      session.startedAt,
      workoutNowMs,
    ],
  );

  // ── Derived ─────────────────────────────────────────────────────────────────
  const naturalCursor = useMemo(() => findCursor(exercises), [exercises]);
  const cursor = viewCursor ?? naturalCursor;
  const stack = useMemo(() => buildStack(exercises, cursor), [exercises, cursor]);
  const progress = useMemo(() => countProgress(exercises), [exercises]);
  const groupSession = useMemo(
    () => ({
      ...session,
      exercises,
      workoutPausedAtWallMs: pausedAtWallMs,
      workoutPausedAccumulatorMs: pausedAccumulatorMs,
    }),
    [exercises, pausedAccumulatorMs, pausedAtWallMs, session],
  );
  const { group, sendMessage, isSending: isGroupChatSending } = useWorkoutGroup({
    accessToken,
    groupId: workoutGroupId,
    session: groupSession,
    userId,
    enabled: Boolean(workoutGroupId),
  });

  // ── Refs ────────────────────────────────────────────────────────────────────
  const coachRecRequestIdRef = useRef(0);
  const liveActivityLastPayloadRef = useRef<string | null>(null);
  const restPeriodIdRef = useRef(0);
  const exercisesRef = useRef(exercises);
  exercisesRef.current = exercises;

  // ── Reset on new session ────────────────────────────────────────────────────
  useEffect(() => {
    setExercises(deepCloneExercises(session.exercises));
    setViewCursor(null);
    setIsPaused(session.workoutPausedAtWallMs != null);
    setPausedAtWallMs(session.workoutPausedAtWallMs ?? null);
    setPausedAccumulatorMs(session.workoutPausedAccumulatorMs ?? 0);
  }, [session.startedAt]);

  // Keep pause clock aligned when the parent session is reconciled from disk.
  useEffect(() => {
    const nextPausedAtWallMs = session.workoutPausedAtWallMs ?? null;
    const nextPausedAccumulatorMs = session.workoutPausedAccumulatorMs ?? 0;
    setIsPaused(nextPausedAtWallMs != null);
    setPausedAtWallMs((current) =>
      current === nextPausedAtWallMs ? current : nextPausedAtWallMs,
    );
    setPausedAccumulatorMs((current) =>
      current === nextPausedAccumulatorMs ? current : nextPausedAccumulatorMs,
    );
  }, [
    session.workoutPausedAccumulatorMs,
    session.workoutPausedAtWallMs,
  ]);

  useEffect(() => {
    let cancelled = false;
    void loadDislikedExercises(userId).then((items) => {
      if (!cancelled) {
        setDislikedExercises(items);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Keep local in-progress weight/reps/unit edits. Only adopt parent when it
  // has strictly more logged sets (watch sync / disk restore). Equal counts
  // may still merge same-shape watch races without wiping typed weight.
  useEffect(() => {
    setExercises((prev) => {
      if (session.exercises === prev) return prev;
      const prevLogged = countLoggedSetsInSession(prev);
      const nextLogged = countLoggedSetsInSession(session.exercises);
      if (nextLogged < prevLogged) {
        return prev;
      }
      if (
        nextLogged === prevLogged &&
        activeExerciseLogDigest(prev) === activeExerciseLogDigest(session.exercises)
      ) {
        return prev;
      }
      // Same shape but different logs (e.g. phone set racing an Apple Watch
      // set): union them so neither device's logged set is silently reverted.
      const merged = mergeLoggedSetState(prev, session.exercises);
      if (merged) {
        return activeExerciseLogDigest(merged) === activeExerciseLogDigest(prev)
          ? prev
          : merged;
      }
      // Structure mismatch: only replace local when parent is ahead on logs,
      // and copy any in-progress drafts onto matching set ids.
      if (!shouldAcceptParentExerciseSnapshot(prev, session.exercises)) {
        return prev;
      }
      return adoptParentPreservingLocalDrafts(prev, session.exercises);
    });
  }, [session.exercises]);

  // ── Persist logged sets to the parent session while the workout is open ─────
  useEffect(() => {
    onSessionUpdate?.(exercises);
  }, [exercises, onSessionUpdate]);

  useEffect(() => {
    onTimerStateChange?.({
      workoutPausedAtWallMs: pausedAtWallMs,
      workoutPausedAccumulatorMs: pausedAccumulatorMs,
    });
  }, [onTimerStateChange, pausedAtWallMs, pausedAccumulatorMs]);

  useEffect(() => {
    // First paint: allow parent→local sync to hydrate a restored rest deadline
    // before we publish a local null and wipe it.
    if (!restPublishHydratedRef.current) {
      restPublishHydratedRef.current = true;
      return;
    }
    skipParentRestSyncRef.current = true;
    onRestTimerChange?.(restState?.endAtMs ?? null);
  }, [onRestTimerChange, restState?.endAtMs]);

  useEffect(() => {
    let cancelled = false;
    void readHideFullScreenRestOverlay().then((hidden) => {
      if (!cancelled) {
        setHideFullScreenRestOverlay(hidden);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Let members bring the full-screen rest timer back after hiding it — the
  // preference can still be set from older builds, so without this it was stuck off.
  const handleShowRestOverlayAgain = useCallback(() => {
    setHideFullScreenRestOverlay(false);
    void persistHideFullScreenRestOverlay(false);
  }, []);

  // "Don't show this again" on the overlay → collapse to the inline bar and
  // remember the choice (the expand button on the bar reverses it).
  const handleHideRestOverlay = useCallback(() => {
    setHideFullScreenRestOverlay(true);
    void persistHideFullScreenRestOverlay(true);
  }, []);

  useEffect(() => {
    if (!restState || hideRestCoachPromo) {
      setRestCoachTip((current) => (current == null ? current : null));
      return;
    }
    let cancelled = false;
    void fetchRestCoachTip({
      profileId: userId,
      restSeed: String(restState.id),
    }).then((tip) => {
      if (!cancelled) {
        setRestCoachTip(tip);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hideRestCoachPromo, restState?.id, userId]);

  useEffect(() => {
    if (!restCoachTip) {
      return;
    }
    posthog.capture("rest_tip_viewed", {
      coach_id: restCoachTip.coach.id,
      coach_handle: restCoachTip.coach.handle,
      tip_date: restCoachTip.date,
      rest_seed: restState?.id ?? null,
    });
  }, [posthog, restCoachTip, restState?.id]);

  const handleRestTipJoin = useCallback(() => {
    if (!restCoachTip) {
      return;
    }
    posthog.capture("rest_tip_cta_clicked", {
      coach_id: restCoachTip.coach.id,
      coach_handle: restCoachTip.coach.handle,
      tip_date: restCoachTip.date,
      checkout_url: restCoachTip.checkout_url,
      rest_seed: restState?.id ?? null,
    });
    void Linking.openURL(restCoachTip.checkout_url).catch(() => undefined);
  }, [posthog, restCoachTip, restState?.id]);

  // Watch-side ±15/skip commands update the parent session first; reconcile
  // that absolute deadline into the local overlay without restarting it.
  useEffect(() => {
    if (skipParentRestSyncRef.current) {
      skipParentRestSyncRef.current = false;
      return;
    }
    const endAtMs = session.restEndAtMs ?? null;
    const pauseOptions = {
      isPaused: pausedAtWallMs != null,
      pausedAtWallMs,
    };
    if (!isRestTimerActive(endAtMs, monotonicNowMs(), pauseOptions)) {
      // Ignore a stale parent null while a fresher local rest is still active
      // (peek → clear → log races can publish null after a new rest starts).
      setRestState((current) => {
        if (
          current &&
          isRestTimerActive(current.endAtMs, monotonicNowMs(), pauseOptions)
        ) {
          return current;
        }
        return current == null ? current : null;
      });
      return;
    }
    // isRestTimerActive(null, …) is false, so endAtMs is non-null past the
    // early return — this guard only narrows the type for the state below.
    if (endAtMs == null) return;
    const nextCursor = findCursor(exercisesRef.current);
    if (!nextCursor) return;
    setRestState((current) => {
      if (current?.endAtMs === endAtMs) return current;
      const cursorForRest = current?.nextCursor ?? nextCursor;
      // Keep the overlay mounted across Watch ±15 adjustments — remounting
      // (new key/id) is what made the countdown appear to glitch in and out.
      if (current) {
        // Same rest, moved deadline (watch ±15/skip): keep startedAt and grow
        // the target — identical semantics to handleAdjustRest, so the ring
        // fill never jumps depending on which device tapped the button.
        return {
          ...current,
          endAtMs,
          targetSeconds: computeRestTotalSeconds(current.startedAt, endAtMs),
          nextCursor: cursorForRest,
        };
      }
      const effectiveNow = resolveRestTimerNowMs(monotonicNowMs(), pauseOptions);
      const targetSeconds = Math.max(
        1,
        computeRestRemainingSeconds(endAtMs, effectiveNow),
      );
      const startedAt = deriveRestStartedAtMs(endAtMs, targetSeconds);
      const exerciseNameAtRest =
        exercisesRef.current[cursorForRest.exerciseIndex]?.name ?? "";
      restPeriodIdRef.current += 1;
      return {
        targetSeconds,
        startedAt,
        endAtMs,
        id: restPeriodIdRef.current,
        nextCursor: cursorForRest,
        nextExerciseNameAtRestStart: exerciseNameAtRest,
      };
    });
  }, [pausedAtWallMs, session.restEndAtMs]);

  // Flush latest local progress to disk as soon as the app leaves the
  // foreground — closes the gap where a kill lands before parent state updates.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "background" && nextState !== "inactive") {
        return;
      }
      onSessionUpdate?.(exercises);
      onTimerStateChange?.({
        workoutPausedAtWallMs: pausedAtWallMs,
        workoutPausedAccumulatorMs: pausedAccumulatorMs,
      });
      onPersistFlush?.({
        exercises,
        workoutPausedAtWallMs: pausedAtWallMs,
        workoutPausedAccumulatorMs: pausedAccumulatorMs,
      });
    });
    return () => sub.remove();
  }, [
    exercises,
    onPersistFlush,
    onSessionUpdate,
    onTimerStateChange,
    pausedAccumulatorMs,
    pausedAtWallMs,
  ]);

  // ── Pause toggle ───────────────────────────────────────────────────────────
  // Capturing pausedAtWallMs lets us add the pause duration to
  // pausedAccumulatorMs on resume so the elapsed clock looks continuous.
  //
  // `shiftRest` extends an in-progress rest by the pause length so remaining
  // time is preserved. Pass `shiftRest: false` when starting a brand-new rest
  // (e.g. after logging a set while paused) — otherwise a nested setRestState
  // can run after the fresh rest is created and add the full pause age onto
  // endAtMs (shows as multi-hour countdowns like 9:04:17).
  const resumeWorkoutClock = useCallback(
    (options?: { shiftRest?: boolean }) => {
      const shiftRest = options?.shiftRest !== false;
      setIsPaused(false);
      setPausedAtWallMs((wallMs) => {
        if (wallMs != null) {
          const delta = Math.max(0, monotonicNowMs() - wallMs);
          setPausedAccumulatorMs((accum) => accum + delta);
          if (shiftRest) {
            setRestState((current) => {
              if (!current) {
                return current;
              }
              const shifted = shiftRestTiming(
                current.startedAt,
                current.endAtMs,
                delta,
              );
              return {
                ...current,
                startedAt: shifted.startedAtMs,
                endAtMs: shifted.endAtMs,
              };
            });
          }
        }
        return null;
      });
    },
    [],
  );

  const handleRestDone = useCallback(() => {
    void cancelRestCompleteCue();
    setRestState(null);
    // Rest is over — resume the workout clock if the athlete had paused mid-rest.
    if (pausedAtWallMs != null) {
      resumeWorkoutClock();
    }
  }, [pausedAtWallMs, resumeWorkoutClock]);

  const handleAdjustRest = useCallback((deltaSeconds: number) => {
    setRestState((current) => {
      if (!current) {
        return current;
      }
      const restPaused = isPaused && pausedAtWallMs != null;
      const nowMs = resolveRestTimerNowMs(monotonicNowMs(), {
        isPaused: restPaused,
        pausedAtWallMs,
      });
      const nextEndAtMs = adjustRestEndAtMs(
        current.endAtMs,
        nowMs,
        deltaSeconds,
      );
      return {
        ...current,
        endAtMs: nextEndAtMs,
        targetSeconds: computeRestTotalSeconds(current.startedAt, nextEndAtMs),
      };
    });
  }, [isPaused, pausedAtWallMs]);

  const startRestAfterLoggedSet = useCallback(
    (
      nextExercises: ActiveExercisePreview[],
      loggedCursor: Cursor,
    ) => {
      // Prefer the next set after what was just logged (peek-ahead / out of order),
      // then any earlier incomplete work still left in the session.
      const nextCursor = resolveRestNextCursorAfterLoggedSet(
        nextExercises,
        loggedCursor,
      );
      if (!nextCursor) {
        setRestState(null);
        return;
      }

      const exerciseRestSeconds = resolveRestSecondsAfterLoggedSet(
        nextExercises,
        loggedCursor,
        nextCursor,
        globalRestSeconds,
        DEFAULT_REST_BETWEEN_SETS_SEC,
      );
      if (exerciseRestSeconds <= 0) {
        setRestState(null);
        return;
      }

      // Clear pause first without shifting — this rest starts now, not from
      // before the pause. Shifting would inflate remaining by the pause age.
      if (pausedAtWallMs != null) {
        resumeWorkoutClock({ shiftRest: false });
      }
      restPeriodIdRef.current += 1;
      const startedAt = monotonicNowMs();
      setRestState({
        targetSeconds: exerciseRestSeconds,
        startedAt,
        endAtMs: computeRestEndAtMs(startedAt, exerciseRestSeconds),
        id: restPeriodIdRef.current,
        nextCursor,
        nextExerciseNameAtRestStart:
          nextExercises[nextCursor.exerciseIndex]?.name ?? "",
      });
    },
    [globalRestSeconds, pausedAtWallMs, resumeWorkoutClock],
  );

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      const now = monotonicNowMs();
      if (next) {
        setPausedAtWallMs(now);
      } else {
        setPausedAtWallMs((wallMs) => {
          if (wallMs != null) {
            const delta = Math.max(0, now - wallMs);
            setPausedAccumulatorMs((accum) => accum + delta);
            setRestState((current) => {
              if (!current) {
                return current;
              }
              const shifted = shiftRestTiming(
                current.startedAt,
                current.endAtMs,
                delta,
              );
              return {
                ...current,
                startedAt: shifted.startedAtMs,
                endAtMs: shifted.endAtMs,
              };
            });
          }
          return null;
        });
      }
      return next;
    });
  }, []);

  const handleOpenSource = useCallback(() => {
    const url = session.sourceUrl?.trim();
    if (!url) {
      return;
    }
    Linking.openURL(url).catch(() => undefined);
  }, [session.sourceUrl]);

  // ── Auto-open finish when all sets done ─────────────────────────────────────
  useEffect(() => {
    if (!cursor && progress.total > 0 && progress.done > 0) {
      setRestState(null);
      setShowFinish(true);
    }
  }, [cursor, progress.done, progress.total]);

  // Rest only makes sense while another set is still waiting — drop stale timers.
  useEffect(() => {
    if (restState && !findCursor(exercises)) {
      setRestState(null);
    }
  }, [exercises, restState]);

  // ── Live Activity ───────────────────────────────────────────────────────────
  // Coarse 10s quantized tick: the memo previously froze `now` at its last
  // dep change (an impure monotonicNowMs() call with no tick in the deps), so
  // the phase could stay "rest" indefinitely. Quantizing keeps the memo pure
  // and bounds staleness at 10s without re-pushing the Activity every 500ms.
  const liveActivityNowMs = Math.floor(workoutNowMs / 10_000) * 10_000;
  const liveActivityProgress = useMemo(
    () =>
      deriveLiveWorkoutProgress(
        exercises,
        restState?.endAtMs ?? null,
        isPaused,
        pausedAtWallMs,
        liveActivityNowMs,
      ),
    [exercises, isPaused, liveActivityNowMs, pausedAtWallMs, restState?.endAtMs],
  );

  useEffect(() => {
    if (!LiveWorkoutActivity.isAvailable() || !liveActivityProgress) return;
    const workoutName = (session.title || "Workout").trim() || "Workout";
    const payload = {
      workoutName,
      exerciseName: liveActivityProgress.exerciseName,
      currentSet: liveActivityProgress.currentSet,
      totalSets: liveActivityProgress.totalSets,
      phase: liveActivityProgress.phase,
      restEndAt: liveActivityProgress.restEndAt,
      nextSet: liveActivityProgress.nextSet,
    } as const;
    const key = JSON.stringify({
      ...payload,
      restEndAt: payload.restEndAt
        ? Math.floor((payload.restEndAt as number) / 1000)
        : null,
    });
    if (liveActivityLastPayloadRef.current === key) return;
    liveActivityLastPayloadRef.current = key;
    void LiveWorkoutActivity.start(payload).then((result) => {
      // Surface why a Live Activity didn't appear (e.g. the per-app iOS "Live
      // Activities" toggle is off → "live_activities_disabled", or the widget
      // extension isn't in the build → module missing). Don't reuse the cached
      // key on failure, so the next progress change retries instead of being
      // silently skipped.
      if (!result.ok) {
        liveActivityLastPayloadRef.current = null;
        if (__DEV__) {
          console.warn("[LiveActivity] start failed:", result.reason);
        }
      }
    });
  }, [liveActivityProgress, session.title]);

  // ── Coach workout context ───────────────────────────────────────────────────
  const coachWorkoutContext = useMemo<ChatWorkoutContext>(
    () =>
      buildCoachWorkoutContext({
        session,
        exercises,
        cursor,
        elapsed,
        isPaused,
        progress,
        defaultWeightUnit: sessionWeightUnit,
      }),
    [
      session,
      exercises,
      cursor,
      elapsed,
      isPaused,
      progress,
      sessionWeightUnit,
    ],
  );

  // ── Workout operations ──────────────────────────────────────────────────────
  const updateCurrentSet = useCallback(
    (patch: Partial<ActiveSetPreview>) => {
      if (!cursor) return;
      setExercises((prev) => {
        const next = deepCloneExercises(prev);
        Object.assign(next[cursor.exerciseIndex].sets[cursor.setIndex], patch);
        return next;
      });
    },
    [cursor],
  );

  // Add/remove a set on the exercise currently in view via the +/- stepper on
  // the set pill. Unilateral exercises grow/shrink a left+right pair at a time.
  const addSetToCurrentExercise = useCallback(() => {
    if (!cursor) return;
    hapticSelection();
    setExercises((prev) => {
      const next = deepCloneExercises(prev);
      const exercise = next[cursor.exerciseIndex];
      if (!exercise) return prev;
      const pair = exercise.isUnilateral ? 2 : 1;
      const last = exercise.sets[exercise.sets.length - 1];
      const base = exercise.sets.length;
      for (let k = 0; k < pair; k += 1) {
        const side = exercise.isUnilateral
          ? k === 0
            ? "left"
            : "right"
          : null;
        exercise.sets.push({
          id: `s-${exercise.id}-${base + k}-${Math.random().toString(36).slice(2, 6)}`,
          label: `Set ${base + k + 1}`,
          targetReps: last?.targetReps ?? null,
          targetDurationSec: last?.targetDurationSec ?? null,
          // Autofill: seed a newly added set from the previous set so the
          // athlete can just tap Log instead of retyping the same load/reps.
          loggedWeight: last?.loggedWeight ?? "",
          loggedReps: last?.loggedReps ?? "",
          weightUnit: last?.weightUnit,
          rir: "",
          completed: false,
          side,
        });
      }
      return next;
    });
  }, [cursor]);

  const removeSetFromCurrentExercise = useCallback(() => {
    if (!cursor) return;
    setExercises((prev) => {
      const next = deepCloneExercises(prev);
      const exercise = next[cursor.exerciseIndex];
      if (!exercise) return prev;
      const pair = exercise.isUnilateral ? 2 : 1;
      if (exercise.sets.length <= pair) return prev;
      // Never delete a set already logged/skipped or the one in view.
      const tail = exercise.sets.slice(-pair);
      if (tail.some((s) => s.completed || s.skipped)) return prev;
      if (exercise.sets.length - pair <= cursor.setIndex) return prev;
      exercise.sets = exercise.sets.slice(0, exercise.sets.length - pair);
      return next;
    });
    hapticSelection();
  }, [cursor]);

  const handleToggleCurrentSetWeightUnit = useCallback(() => {
    if (!cursor) return;
    hapticSelection();
    const set = exercises[cursor.exerciseIndex]?.sets[cursor.setIndex];
    const fromUnit = set?.weightUnit ?? sessionWeightUnit;
    const toUnit: WeightUnit = fromUnit === "kg" ? "lb" : "kg";
    handleWeightUnitSystemChange(measurementSystemForWeightUnit(toUnit));
  }, [cursor, exercises, handleWeightUnitSystemChange, sessionWeightUnit]);

  const resolveSetSuggestion = useCallback(
    (
      exercise: ActiveExercisePreview,
      setIndex: number,
      displayUnit: "lb" | "kg" = sessionWeightUnit,
    ): SuggestedNextSet | null =>
      resolveSuggestedNextSetForWorkoutSet({
        exercise,
        setIndex,
        displayUnit,
        workoutType: session.workoutPlan?.workout_type,
        historicalSet:
          resolveHistoricalLiftSetSnapshot?.(exercise.name, setIndex + 1) ??
          null,
      }),
    [
      sessionWeightUnit,
      resolveHistoricalLiftSetSnapshot,
      session.workoutPlan?.workout_type,
    ],
  );

  /**
   * Opening-set prefill: seed each exercise's first set with the weight the
   * athlete opened that lift with last session, so the common case is "tap Log"
   * instead of retyping. Blanks only — a set that's completed, skipped, or
   * already has a weight is never touched.
   *
   * Lift history loads asynchronously, so this retries as snapshots arrive. Each
   * exercise is prefilled at most once per session (tracked below), which means
   * clearing the field stays cleared.
   */
  const prefilledOpeningSetsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!resolveHistoricalLiftSetSnapshot) return;
    const prefilled = prefilledOpeningSetsRef.current;

    // Decide which sets to fill *outside* the state updater: React can invoke an
    // updater twice in dev StrictMode, and marking exercises as prefilled from
    // in there would make the second pass discard its own result.
    const fills = new Map<string, string>();
    for (const exercise of exercisesRef.current) {
      const openingSet = exercise.sets[0];
      const key = `${session.startedAt}:${exercise.id}`;
      if (!openingSet || prefilled.has(key)) continue;
      if (openingSet.completed || openingSet.skipped) continue;
      if (openingSet.targetDurationSec != null) continue;
      if (String(openingSet.loggedWeight ?? "").trim()) continue;

      const previousWeight = formatPreviousWeightText(
        resolveHistoricalLiftSetSnapshot(exercise.name, 1),
        sessionWeightUnit,
      );
      // No history for this lift yet — leave it unmarked so a later snapshot
      // load still gets a chance to fill it.
      if (!previousWeight) continue;
      fills.set(exercise.id, previousWeight);
      prefilled.add(key);
    }
    if (fills.size === 0) return;

    setExercises((prev) => {
      const next = deepCloneExercises(prev);
      let didPrefill = false;
      for (const exercise of next) {
        const weight = fills.get(exercise.id);
        const openingSet = exercise.sets[0];
        if (!weight || !openingSet) continue;
        // Re-check against the freshest state — the athlete may have typed or
        // logged between this effect deciding and React applying the update.
        if (openingSet.completed || openingSet.skipped) continue;
        if (String(openingSet.loggedWeight ?? "").trim()) continue;
        openingSet.loggedWeight = weight;
        openingSet.weightUnit = sessionWeightUnit;
        didPrefill = true;
      }
      return didPrefill ? next : prev;
    });
  }, [
    resolveHistoricalLiftSetSnapshot,
    session.startedAt,
    sessionWeightUnit,
    exercises,
  ]);

  const handleTakeWeightScanPhoto = useCallback(async () => {
      if (!accessToken) {
        Alert.alert("Sign in required", "Sign in to scan weights from photos.");
        return;
      }

      setWeightScanVisible(false);

      try {
        const picked = await pickExerciseMachinePhotoFromCamera();
        if (!picked) {
          return;
        }

        const result = await scanWeightFromPhoto(accessToken, {
          fileUri: picked.fileUri,
          mimeType: picked.mimeType,
        });
        const currentSetUnit =
          cursor != null
            ? (exercises[cursor.exerciseIndex]?.sets[cursor.setIndex]
                ?.weightUnit ?? sessionWeightUnit)
            : sessionWeightUnit;
        const formatted = formatScannedWeightForDisplay(
          result.weight,
          result.unit,
          currentSetUnit,
        );
        updateCurrentSet({
          loggedWeight: formatted,
          weightUnit: currentSetUnit,
        });
      } catch (error) {
        Alert.alert(
          "Couldn't read weight",
          error instanceof Error
            ? error.message
            : "Try the stack label, screen, or plates.",
        );
      }
    },
    [accessToken, cursor, exercises, sessionWeightUnit, updateCurrentSet],
  );

  const logCurrentSet = useCallback(() => {
    if (!cursor) return;

    const exercise = exercises[cursor.exerciseIndex];
    const set = exercise?.sets[cursor.setIndex];
    if (exercise && set && set.targetDurationSec == null) {
      const weightText = String(set.loggedWeight).trim();
      if (weightText) {
        const weightCheck = validateLoggedLiftWeight(
          exercise.name,
          weightText,
          set.weightUnit ?? sessionWeightUnit,
        );
        if (!weightCheck.ok) {
          Alert.alert("Weight too high", weightCheck.message);
          return;
        }
      }
    }

    hapticSetLogged();
    setViewCursor(null);

    let loggedSetLabel = "";
    let nextExercises: ActiveExercisePreview[] = [];

    setExercises((prev) => {
      const next = deepCloneExercises(prev);
      const exercise = next[cursor.exerciseIndex];
      const set = exercise.sets[cursor.setIndex];
      const finalWeight =
        set.loggedWeight ||
        (set.targetReps != null ? "" : "");
      const finalReps =
        set.loggedReps ||
        (set.targetReps != null ? String(set.targetReps) : "") ||
        (set.targetDurationSec != null ? String(set.targetDurationSec) : "");
      set.loggedWeight = finalWeight;
      set.loggedReps = finalReps;
      if (String(finalWeight).trim()) {
        set.weightUnit = set.weightUnit ?? sessionWeightUnit;
      }
      set.completed = true;

      // Autofill: carry this set's load/reps into the next unlogged set so the
      // athlete just taps Log next time instead of retyping. Only fill blanks —
      // never overwrite something the athlete already entered.
      const carryWeight = String(finalWeight).trim();
      const carryReps = String(finalReps).trim();
      const nextSet = exercise.sets[cursor.setIndex + 1];
      if (nextSet && !nextSet.completed && !nextSet.skipped) {
        if (carryWeight && !String(nextSet.loggedWeight).trim()) {
          nextSet.loggedWeight = finalWeight;
          nextSet.weightUnit = set.weightUnit ?? sessionWeightUnit;
        }
        if (carryReps && !String(nextSet.loggedReps).trim()) {
          nextSet.loggedReps = finalReps;
        }
      }

      loggedSetLabel =
        summarizeLoggedSet(set, sessionWeightUnit) ??
        `${exercise.name} set ${cursor.setIndex + 1}`;
      nextExercises = next;
      return next;
    });

    onSetLogged?.({
      exerciseName: nextExercises[cursor.exerciseIndex]?.name ?? "Exercise",
      setIndex: cursor.setIndex,
    });

    const nextCursor = findCursor(nextExercises);
    startRestAfterLoggedSet(nextExercises, cursor);

    const requestId = ++coachRecRequestIdRef.current;
    const nextProgress = countProgress(nextExercises);
    const recommendationIntent = resolveCoachSetRecommendationIntent({
      exercises: nextExercises,
      loggedCursor: cursor,
      nextCursor,
    });
    const workoutSnapshot = buildCoachWorkoutContext({
      session,
      exercises: nextExercises,
      cursor: nextCursor,
      elapsed,
      isPaused,
      progress: nextProgress,
      defaultWeightUnit: sessionWeightUnit,
    });

    void requestCoachSetRecommendation({
      workout: workoutSnapshot,
      history: coachMessages,
      accessToken,
      loggedSetLabel,
      intent: recommendationIntent,
    })
      .then((recommendation) => {
        if (!recommendation || requestId !== coachRecRequestIdRef.current) {
          return;
        }
        appendCoachSetRecommendation(setCoachMessages, loggedSetLabel, recommendation);
      })
      .catch(() => undefined);
  }, [
    accessToken,
    coachMessages,
    cursor,
    elapsed,
    globalRestSeconds,
    isPaused,
    onSetLogged,
    pausedAtWallMs,
    sessionWeightUnit,
    startRestAfterLoggedSet,
    session,
    setCoachMessages,
  ]);

  const skipCurrentSet = useCallback(() => {
    if (!cursor) return;
    setViewCursor(null);

    let nextExercises: ActiveExercisePreview[] = [];
    setExercises((prev) => {
      const next = deepCloneExercises(prev);
      const exercise = next[cursor.exerciseIndex];
      const target = exercise?.sets[cursor.setIndex];
      if (!exercise || !target) return prev;
      target.skipped = true;

      // Unilateral exercises store each working set as a left/right pair. Skipping
      // "this set" means skipping the whole round — otherwise the mirror limb
      // immediately resurfaces as what looks like a brand-new set.
      if (exercise.isUnilateral) {
        const siblingIndex =
          cursor.setIndex % 2 === 0 ? cursor.setIndex + 1 : cursor.setIndex - 1;
        const sibling = exercise.sets[siblingIndex];
        if (sibling && sibling.side && !sibling.completed) {
          sibling.skipped = true;
        }
      }

      nextExercises = next;
      return next;
    });

    startRestAfterLoggedSet(nextExercises, cursor);
  }, [cursor, startRestAfterLoggedSet]);

  const handleWorkoutBack = useCallback((): boolean => {
    setRestState(null);
    setShowFinish(false);
    setViewCursor(null);

    const current = findCursor(exercises);
    const previous = findPreviousSetCursor(exercises, current);
    if (!previous) {
      onBack();
      return false;
    }

    setExercises((prev) => {
      const active = findCursor(prev);
      const target = findPreviousSetCursor(prev, active);
      if (!target) return prev;
      return applySetNavigation(prev, target);
    });
    return true;
  }, [exercises, onBack]);

  useHardwareBackHandler(handleWorkoutBack);

  const handleSelectExercise = useCallback(
    (exerciseIndex: number) => {
      setShowFinish(false);

      const progressCursor = findCursor(exercises);

      // Tapping the exercise you're currently on (e.g. after peeking ahead at a
      // later one) should just drop the peek and return to your live set. It
      // must never rewind, or it would wipe the sets you've already logged here.
      if (progressCursor && exerciseIndex === progressCursor.exerciseIndex) {
        setViewCursor(null);
        return;
      }

      // Deliberately jumping back to an earlier, already-finished exercise
      // rewinds progress to that point.
      if (progressCursor && exerciseIndex < progressCursor.exerciseIndex) {
        setRestState(null);
        setViewCursor(null);
        setExercises((prev) => applyExerciseJumpNavigation(prev, exerciseIndex));
        return;
      }

      // Peek ahead at a later exercise — keep any active rest running so a
      // quick peek + log does not race a parent null rest sync and kill the timer.
      const target = resolveExerciseViewCursor(exercises, exerciseIndex);
      if (!target) {
        return;
      }
      setViewCursor(target);
    },
    [exercises],
  );

  const handleExerciseReorder = useCallback((nextExercises: ActiveExercisePreview[]) => {
    setViewCursor((view) => {
      if (!view) {
        return view;
      }
      return remapCursorAfterExerciseReorder(
        exercisesRef.current,
        nextExercises,
        view,
      );
    });
    setExercises(nextExercises);
  }, []);

  const handleFinish = useCallback(
    (difficulty: string | null, notes?: string | null) => {
      const updatedSession: ActiveSessionPreview = {
        ...session,
        exercises,
      };
      onFinish(updatedSession, difficulty, notes);
    },
    [session, exercises, onFinish],
  );

  // ── Rest overlay info ───────────────────────────────────────────────────────
  const activeRestCursor = restState?.nextCursor ?? null;
  const restExerciseName = activeRestCursor
    ? exercises[activeRestCursor.exerciseIndex]?.name ?? "Next exercise"
    : "";
  const restIsSuperset =
    activeRestCursor != null &&
    getSupersetId(exercises[activeRestCursor.exerciseIndex]) != null &&
    getContiguousSupersetGroup(exercises, activeRestCursor.exerciseIndex).length > 1;
  const restNextSetLabel = activeRestCursor
    ? `${restIsSuperset ? "Superset · " : ""}Set ${activeRestCursor.setIndex + 1} of ${exercises[activeRestCursor.exerciseIndex]?.sets.length ?? 0}`
    : "";
  const restNextExerciseId = activeRestCursor
    ? exercises[activeRestCursor.exerciseIndex]?.id ?? null
    : null;
  const restExerciseWasSwapped = Boolean(
    restState &&
      restExerciseName &&
      restExerciseName !== restState.nextExerciseNameAtRestStart,
  );
  const restSuggestedNextSet = useMemo((): SuggestedNextSet | null => {
    if (!activeRestCursor || restExerciseWasSwapped) {
      return null;
    }
    const exercise = exercises[activeRestCursor.exerciseIndex];
    if (!exercise) {
      return null;
    }
    return resolveSetSuggestion(exercise, activeRestCursor.setIndex);
  }, [
    activeRestCursor,
    exercises,
    restExerciseWasSwapped,
    resolveSetSuggestion,
  ]);
  const restNextDetailLabel = useMemo(() => {
    if (restExerciseWasSwapped || !hasMeaningfulSuggestedNextSet(restSuggestedNextSet)) {
      return restNextSetLabel;
    }
    return formatSuggestedNextSetPreview(restSuggestedNextSet) ?? restNextSetLabel;
  }, [
    restExerciseWasSwapped,
    restNextSetLabel,
    restSuggestedNextSet,
  ]);

  // ── Rest completion notification (background / locked phone) ───────────────
  useEffect(() => {
    if (!restState) {
      void cancelRestCompleteCue();
      return undefined;
    }

    const restPaused = isPaused && pausedAtWallMs != null;
    if (restPaused) {
      void cancelRestCompleteCue();
      return undefined;
    }

    void scheduleRestCompleteCue({
      // endAtMs is monotonic-domain; the OS fires notifications on the wall
      // clock, so convert at this boundary or the ping drifts off the ring.
      fireAtMs: monotonicToWallMs(restState.endAtMs),
      nextExerciseName: restExerciseName,
    });

    return () => {
      void cancelRestCompleteCue();
    };
  }, [
    isPaused,
    pausedAtWallMs,
    restExerciseName,
    // Only the fields the notification depends on — the whole restState object
    // changes identity on every unrelated tweak and would churn the OS
    // schedule (cancel + getAll sweep + re-schedule) each time.
    restState?.id,
    restState?.endAtMs,
  ]);

  // ── Editing exercise ────────────────────────────────────────────────────────
  const editingExercise = useMemo(
    () => exercises.find((e) => e.id === editingExerciseId) ?? null,
    [exercises, editingExerciseId],
  );

  const exerciseMenuExercise = useMemo(
    () => exercises.find((e) => e.id === exerciseMenuExerciseId) ?? null,
    [exercises, exerciseMenuExerciseId],
  );

  const canSnapWeightFromMenu = useMemo(() => {
    if (!accessToken || cursor == null || exerciseMenuExerciseId == null) {
      return false;
    }
    const exercise = exercises[cursor.exerciseIndex];
    if (!exercise || exercise.id !== exerciseMenuExerciseId) {
      return false;
    }
    const set = exercise.sets[cursor.setIndex];
    return set?.targetDurationSec == null;
  }, [accessToken, cursor, exerciseMenuExerciseId, exercises]);

  const warmUpExercise = useMemo(
    () => exercises.find((e) => e.id === warmUpExerciseId) ?? null,
    [exercises, warmUpExerciseId],
  );

  const openWarmUpCalculator = useCallback((exerciseId: string) => {
    setEditingExerciseId(null);
    setExerciseMenuExerciseId(null);
    requestAnimationFrame(() => {
      setWarmUpExerciseId(exerciseId);
    });
  }, []);

  const handleWarmUpInsert = useCallback(
    (updatedExercise: ActiveExercisePreview) => {
      setExercises((prev) =>
        prev.map((exercise) =>
          exercise.id === updatedExercise.id ? updatedExercise : exercise,
        ),
      );
      setWarmUpExerciseId(null);
      setEditingExerciseId(null);
      setViewCursor({
        exerciseIndex: exercises.findIndex((exercise) => exercise.id === updatedExercise.id),
        setIndex: 0,
      });
    },
    [exercises],
  );

  const swappingExercise = useMemo(
    () => exercises.find((e) => e.id === swappingExerciseId) ?? null,
    [exercises, swappingExerciseId],
  );

  const swapContext = useMemo(
    () => ({
      workoutType: session.workoutPlan?.workout_type ?? null,
      muscleGroups: session.workoutPlan?.muscle_groups ?? null,
      equipment: session.workoutPlan?.equipment ?? null,
      excludeNames: [
        ...dislikedExercises,
        ...exercises.map((exercise) => exercise.name),
      ],
    }),
    [dislikedExercises, exercises, session.workoutPlan],
  );

  const openSwapSheet = useCallback(
    (exerciseId: string, initialQuery?: string | null) => {
      setEditingExerciseId(null);
      setExerciseMenuExerciseId(null);
      setSwapInitialQuery(initialQuery ?? null);
      setSwappingExerciseId(exerciseId);
    },
    [],
  );

  const handleRemoveExercise = useCallback((exerciseId: string) => {
    hapticSelection();
    setViewCursor(null);
    setExerciseMenuExerciseId(null);
    setEditingExerciseId(null);
    setExercises((prev) => prev.filter((exercise) => exercise.id !== exerciseId));
  }, []);

  const handleRemoveExerciseAtIndex = useCallback(
    (exerciseIndex: number) => {
      const exercise = exercises[exerciseIndex];
      if (!exercise) {
        return;
      }
      handleRemoveExercise(exercise.id);
    },
    [exercises, handleRemoveExercise],
  );

  const handleChangeExerciseAtIndex = useCallback(
    (exerciseIndex: number) => {
      const exercise = exercises[exerciseIndex];
      if (!exercise) {
        return;
      }
      hapticSelection();
      openSwapSheet(exercise.id);
    },
    [exercises, openSwapSheet],
  );

  const handleDislikeExercise = useCallback(
    (exerciseId: string) => {
      const exercise = exercises.find((item) => item.id === exerciseId);
      if (!exercise) {
        return;
      }
      Alert.alert(
        "Don't use this again?",
        `We'll avoid "${exercise.name}" in future workouts and help you swap it now.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Don't use again",
            style: "destructive",
            onPress: () => {
              void (async () => {
                const next = await addDislikedExercise(userId, exercise.name);
                setDislikedExercises(next);
                if (accessToken) {
                  void reportDislikedExercise(accessToken, exercise.name).catch(() => {});
                }
                openSwapSheet(exerciseId);
              })();
            },
          },
        ],
      );
    },
    [accessToken, exercises, openSwapSheet, userId],
  );

  const handleSwapExercise = useCallback(
    (exerciseId: string, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) {
        setSwappingExerciseId(null);
        setSwapInitialQuery(null);
        return;
      }
      const catalogMatch = matchCatalogExercise(trimmed);
      const resolvedName = catalogMatch?.name ?? trimmed;
      setExercises((prev) => applyExerciseSwap(prev, exerciseId, resolvedName));
      setSwappingExerciseId(null);
      setSwapInitialQuery(null);
      setCoachMessages((prev) =>
        prev.map((message) =>
          message.swapExerciseName && !message.swapApplied
            ? { ...message, swapApplied: true }
            : message,
        ),
      );
      posthog.capture("coach_swap_applied", {
        exercise_name: resolvedName,
        matched_catalog: Boolean(catalogMatch),
      });
    },
    [posthog],
  );

  const handleCoachApplySwap = useCallback(
    (suggestedName: string) => {
      const exerciseIndex = cursor?.exerciseIndex;
      if (exerciseIndex == null) return;
      const exercise = exercises[exerciseIndex];
      if (!exercise) return;
      openSwapSheet(exercise.id, suggestedName);
    },
    [cursor?.exerciseIndex, exercises, openSwapSheet],
  );

  const handleBrowseExercises = useCallback(() => {
    if (!canAddExercise) {
      handleExerciseLimitReached();
      return;
    }
    setShowOverview(false);
    setShowFinish(false);
    setRestState(null);
    setIsExercisePickerVisible(true);
  }, [canAddExercise, handleExerciseLimitReached]);

  useEffect(() => {
    if (
      !openExercisePickerOnMount ||
      didAutoOpenExercisePickerRef.current ||
      exercises.length > 0
    ) {
      return;
    }
    didAutoOpenExercisePickerRef.current = true;
    setIsExercisePickerVisible(true);
    onExercisePickerOpened?.();
  }, [exercises.length, onExercisePickerOpened, openExercisePickerOnMount]);

  const didAutoOpenFinishRef = useRef(false);
  useEffect(() => {
    if (!openFinishOnMount) {
      didAutoOpenFinishRef.current = false;
      return;
    }
    if (didAutoOpenFinishRef.current) {
      return;
    }
    didAutoOpenFinishRef.current = true;
    setShowFinish(true);
    onFinishOpened?.();
  }, [openFinishOnMount, onFinishOpened]);

  const handleExercisesPicked = useCallback((incoming: WorkoutExercise[]) => {
    if (!incoming.length) {
      return;
    }
    if (!canAddWorkoutExercise(exercises.length, isPro)) {
      handleExerciseLimitReached();
      return;
    }
    let count = exercises.length;
    const additions: ActiveExercisePreview[] = [];
    for (const exercise of incoming) {
      if (!canAddWorkoutExercise(count, isPro)) {
        break;
      }
      additions.push(
        createActiveExercisePreviewFromWorkoutExercise(exercise, {
          defaultWeightUnit: sessionWeightUnit,
        }),
      );
      count += 1;
    }
    if (!additions.length) {
      handleExerciseLimitReached();
      return;
    }
    setExercises((prev) => {
      const insertAfter = resolveInsertAfterExerciseIndex(prev);
      const { exercises: next, firstAddedIndex } = insertExercisesAfterIndex(
        prev,
        additions,
        insertAfter,
      );
      if (!findCursor(prev)) {
        const target = resolveExerciseJumpCursor(next, firstAddedIndex);
        if (!target) {
          return next;
        }
        return applySetNavigation(next, target);
      }
      return next;
    });
    setViewCursor(null);
    setIsExercisePickerVisible(false);
    setRestState(null);
    setShowFinish(false);
    if (additions.length < incoming.length) {
      handleExerciseLimitReached();
    }
  }, [exercises.length, handleExerciseLimitReached, isPro, sessionWeightUnit]);

  const handleExercisePicked = useCallback((exercise: WorkoutExercise) => {
    handleExercisesPicked([exercise]);
  }, [handleExercisesPicked]);

  const existingExerciseNames = useMemo(
    () => exercises.map((exercise) => exercise.name),
    [exercises],
  );

  const plateCalculatorUnit = useMemo((): "lb" | "kg" => {
    if (!cursor) {
      return sessionWeightUnit;
    }
    const set = exercises[cursor.exerciseIndex]?.sets[cursor.setIndex];
    return set?.weightUnit ?? sessionWeightUnit;
  }, [cursor, exercises, sessionWeightUnit]);

  const suggestedPlateTotalWeight = useMemo(() => {
    if (!cursor) {
      return null;
    }
    const exercise = exercises[cursor.exerciseIndex];
    const set = exercise?.sets[cursor.setIndex];
    if (
      !exercise ||
      !isBarbellExercise(exercise.name) ||
      !set ||
      set.targetDurationSec != null
    ) {
      return null;
    }
    const weight = String(set.loggedWeight ?? "").trim();
    return weight || null;
  }, [cursor, exercises]);

  const handleOpenPlateCalculator = useCallback(() => {
    if (!isPro) {
      promptUpgrade("plate_calculator");
      return;
    }
    setPlateCalculatorVisible(true);
  }, [isPro, promptUpgrade]);


  const C = darkColors;

  return (
    <View
      style={[styles.screen, { paddingTop: topInset }]}
      pointerEvents="box-none"
    >
      <View style={styles.mainColumn}>
      {/* Top bar */}
      <WorkoutTopBar
        title={session.title}
        elapsed={elapsed}
        done={progress.done}
        total={progress.total}
        isPaused={isPaused}
        watchHeartRateBpm={watchHeartRateBpm}
        onExit={onBack}
        onTogglePause={togglePause}
        sourceUrl={session.sourceUrl}
        onOpenSource={handleOpenSource}
        onFinish={() => setShowFinish(true)}
        onOpenCoach={() => setCoachOpen(true)}
        onOpenPlateCalculator={handleOpenPlateCalculator}
      />

      <WorkoutGroupPanel
        bottomInset={androidBottomInset}
        group={group}
        isSending={isGroupChatSending}
        onSendMessage={sendMessage}
        viewerUserId={userId}
      />

      {/* Exercise strip */}
      {exercises.length > 0 ? (
        <View style={styles.strip}>
          <WorkoutExerciseStrip
            exercises={exercises}
            currentExerciseIndex={cursor?.exerciseIndex ?? exercises.length - 1}
            currentSetIndex={cursor?.setIndex ?? 0}
            onReorder={handleExerciseReorder}
            onSelectExercise={handleSelectExercise}
            onChangeExercise={handleChangeExerciseAtIndex}
            onRemoveExercise={handleRemoveExerciseAtIndex}
            onAddExercise={handleBrowseExercises}
          />
        </View>
      ) : null}

      {/* Card stack area */}
      <View
        style={[
          styles.stackArea,
          androidBottomInset > 0
            ? { paddingBottom: 16 + androidBottomInset }
            : null,
          restState && hideFullScreenRestOverlay
            ? { paddingBottom: 96 + androidBottomInset }
            : null,
        ]}
      >
        {stack.length > 0 ? (
          <View style={StyleSheet.absoluteFillObject}>
            {[...stack]
              .reverse()
              .map((item, revIdx) => {
                const stackIdx = stack.length - 1 - revIdx;
                const isTop = stackIdx === 0;
                const setDisplayUnit = item.set.weightUnit ?? sessionWeightUnit;
                const suggestedNextSet = resolveSetSuggestion(
                  item.exercise,
                  item.setIndex,
                  setDisplayUnit,
                );
                const historicalSet =
                  resolveHistoricalLiftSetSnapshot?.(
                    item.exercise.name,
                    item.setIndex + 1,
                  ) ?? null;
                const liftSummary = resolveExerciseLiftSummary?.(
                  item.exercise.name,
                );
                const previousWeightText = formatPreviousWeightText(
                  historicalSet,
                  sessionWeightUnit,
                );
                const previousRepsText = formatPreviousRepsText(historicalSet);
                return (
                  <WorkoutSetCard
                    key={`${item.exercise.id}-${item.set.id}`}
                    exercise={item.exercise}
                    set={item.set}
                    setIndexInExercise={item.setIndex}
                    exerciseIndex={item.exerciseIndex}
                    isTopCard={isTop}
                    zIndex={10 - stackIdx}
                    offsetY={stackIdx * 8}
                    scale={1 - stackIdx * 0.035}
                    onLog={isTop ? logCurrentSet : () => {}}
                    onSkip={isTop ? skipCurrentSet : () => {}}
                    onBack={isTop ? handleWorkoutBack : () => {}}
                    showBackButton={
                      isTop && (item.exerciseIndex > 0 || item.setIndex > 0)
                    }
                    onWeightChange={
                      isTop
                        ? (v) => {
                            const currentUnit =
                              item.set.weightUnit ?? sessionWeightUnit;
                            updateCurrentSet({
                              loggedWeight: v,
                              weightUnit: currentUnit,
                            });
                          }
                        : () => {}
                    }
                    onRepsChange={
                      isTop
                        ? (v) => {
                            updateCurrentSet({ loggedReps: v });
                          }
                        : () => {}
                    }
                    onEditExercise={
                      isTop
                        ? () => setExerciseMenuExerciseId(item.exercise.id)
                        : () => {}
                    }
                    onOpenFormGuide={
                      isTop
                        ? () =>
                            setFormGuideTarget({
                              name: item.exercise.name,
                              notes: item.exercise.notes,
                            })
                        : () => {}
                    }
                    onAskCoach={isTop ? () => setCoachOpen(true) : undefined}
                    lastLiftLabel={
                      resolveLastLiftLabel
                        ? resolveLastLiftLabel(item.exercise.name, item.setIndex + 1)
                        : null
                    }
                    lastSessionLabel={liftSummary?.lastSessionLabel ?? null}
                    previousWeightText={previousWeightText}
                    previousRepsText={previousRepsText}
                    personalRecordLabel={liftSummary?.personalRecordLabel ?? null}
                    suggestedNextSet={suggestedNextSet}
                    weightUnit={sessionWeightUnit}
                    onAddSet={isTop ? addSetToCurrentExercise : undefined}
                    onRemoveSet={isTop ? removeSetFromCurrentExercise : undefined}
                  />
                );
              })}
          </View>
        ) : exercises.length === 0 ? (
          <EmptyWorkoutStartHero onAddExercise={handleBrowseExercises} />
        ) : (
          <FinishedHero
            onFinish={() => setShowFinish(true)}
            onAddExercise={handleBrowseExercises}
          />
        )}
      </View>
      </View>

      {/* Rest overlay / compact bar */}
      {restState && !hideFullScreenRestOverlay ? (
        <WorkoutRestOverlay
          key={restState.id}
          startedAtMs={restState.startedAt}
          endAtMs={restState.endAtMs}
          targetSeconds={restState.targetSeconds}
          exerciseName={restExerciseName}
          nextSetLabel={restNextDetailLabel}
          showRecommendedWeight={
            !restExerciseWasSwapped &&
            hasMeaningfulSuggestedNextSet(restSuggestedNextSet)
          }
          isWorkoutPaused={isPaused}
          pausedAtWallMs={pausedAtWallMs}
          onDone={handleRestDone}
          onSkip={handleRestDone}
          onAdjustRest={handleAdjustRest}
          onCoach={() => setCoachOpen(true)}
          onSwitchExercise={
            restNextExerciseId
              ? () => openSwapSheet(restNextExerciseId)
              : undefined
          }
          restCoachTip={hideRestCoachPromo ? null : restCoachTip}
          onRestTipJoin={handleRestTipJoin}
          onHidePreference={handleHideRestOverlay}
        />
      ) : null}

      {restState && hideFullScreenRestOverlay ? (
        <WorkoutRestInlineBar
          key={restState.id}
          endAtMs={restState.endAtMs}
          exerciseName={restExerciseName}
          isWorkoutPaused={isPaused}
          pausedAtWallMs={pausedAtWallMs}
          onDone={handleRestDone}
          onSkip={handleRestDone}
          onExpand={handleShowRestOverlayAgain}
        />
      ) : null}

      <ExerciseMachineScanModal
        visible={weightScanVisible}
        onClose={() => setWeightScanVisible(false)}
        onTakePhoto={handleTakeWeightScanPhoto}
        themeMode={themeMode}
        eyebrow="WEIGHT SCAN"
        title="Snap the weight"
        body="Photograph the stack pin, digital readout, or loaded bar and we'll fill in the weight."
        primaryLabel="Take photo"
      />

      <ExerciseOptionsSheet
        exerciseName={exerciseMenuExercise?.name ?? null}
        visible={exerciseMenuExerciseId != null}
        onClose={() => setExerciseMenuExerciseId(null)}
        onEdit={() => {
          const exerciseId = exerciseMenuExerciseId;
          if (!exerciseId) return;
          setExerciseMenuExerciseId(null);
          setEditingExerciseId(exerciseId);
        }}
        onInfo={
          exerciseMenuExercise
            ? () =>
                setFormGuideTarget({
                  name: exerciseMenuExercise.name,
                  notes: exerciseMenuExercise.notes,
                })
            : undefined
        }
        weightUnit={sessionWeightUnit}
        onToggleWeightUnit={
          exerciseMenuExercise &&
          !exerciseMenuExercise.sets.some((s) => s.targetDurationSec != null)
            ? handleToggleCurrentSetWeightUnit
            : undefined
        }
        onSnapWeight={
          canSnapWeightFromMenu
            ? () => setWeightScanVisible(true)
            : undefined
        }
        onSubstitute={
          exerciseMenuExerciseId
            ? () => openSwapSheet(exerciseMenuExerciseId)
            : undefined
        }
        onDislike={
          exerciseMenuExerciseId
            ? () => handleDislikeExercise(exerciseMenuExerciseId)
            : undefined
        }
        onEditWorkout={() => setShowOverview(true)}
        onRemove={() => {
          const exerciseId = exerciseMenuExerciseId;
          if (!exerciseId) return;
          handleRemoveExercise(exerciseId);
        }}
      />

      {/* Edit sheet */}
      {editingExercise ? (
        <WorkoutEditSheet
          exercise={editingExercise}
          canUseWarmUpCalculator={isPro}
          onClose={() => setEditingExerciseId(null)}
          onOpenWarmUpCalculator={() => {
            if (editingExerciseId) {
              openWarmUpCalculator(editingExerciseId);
            }
          }}
          onUpdate={(updated) => {
            setExercises((prev) =>
              prev.map((e) => (e.id === updated.id ? updated : e)),
            );
          }}
          onRemove={() => {
            setExercises((prev) =>
              prev.filter((e) => e.id !== editingExerciseId),
            );
            setEditingExerciseId(null);
          }}
          onSwap={() => {
            const id = editingExerciseId;
            setEditingExerciseId(null);
            if (id) openSwapSheet(id);
          }}
          onUnitSystemChange={
            onUnitSystemChange ? handleWeightUnitSystemChange : undefined
          }
          unitSystem={onUnitSystemChange ? unitSystem : undefined}
        />
      ) : null}

      {/* Overview sheet */}
      {showOverview ? (
        <WorkoutOverviewSheet
          title={session.title}
          exercises={exercises}
          sourceUrl={session.sourceUrl}
          onClose={() => setShowOverview(false)}
          onEditExercise={(id) => {
            setShowOverview(false);
            setEditingExerciseId(id);
          }}
          onSwapExercise={(id) => {
            requestAnimationFrame(() => openSwapSheet(id));
          }}
          onDislikeExercise={(id) => {
            handleDislikeExercise(id);
          }}
          onRemoveExercise={(id) => {
            setExercises((prev) => prev.filter((e) => e.id !== id));
          }}
          onRename={(next) => onRenameWorkout?.(next)}
          onDiscard={onDiscard}
          onInviteFriends={
            onInviteFriends
              ? () => {
                  setShowOverview(false);
                  onInviteFriends();
                }
              : undefined
          }
          onReorder={handleExerciseReorder}
          onBrowseExercises={handleBrowseExercises}
          canAddExercise={canAddExercise}
          onExerciseLimitReached={handleExerciseLimitReached}
          onAddExercise={(name) => {
            if (!canAddWorkoutExercise(exercises.length, isPro)) {
              handleExerciseLimitReached();
              return;
            }
            // Reuse the shared builder so quick-added unilateral movements get
            // paired left/right sets just like catalog picks.
            const newExercise = createActiveExercisePreviewFromWorkoutExercise(
              {
                name,
                sets: 3,
                reps: 10,
                duration_sec: null,
                rest_sec: null,
                notes: null,
              },
              { defaultWeightUnit: sessionWeightUnit },
            );
            setExercises((prev) => {
              const insertAfter = resolveInsertAfterExerciseIndex(prev);
              const { exercises: next, firstAddedIndex } = insertExercisesAfterIndex(
                prev,
                [newExercise],
                insertAfter,
              );
              if (!findCursor(prev)) {
                const target = resolveExerciseJumpCursor(next, firstAddedIndex);
                if (!target) {
                  return next;
                }
                return applySetNavigation(next, target);
              }
              return next;
            });
            setViewCursor(null);
            setRestState(null);
            setShowFinish(false);
          }}
        />
      ) : null}

      {/* Swap sheet — after overview so it stacks above the workout list modal */}
      {swappingExercise ? (
        <WorkoutSwapSheet
          exercise={swappingExercise}
          initialQuery={swapInitialQuery}
          swapContext={swapContext}
          themeMode={themeMode}
          userId={userId}
          onClose={() => {
            setSwappingExerciseId(null);
            setSwapInitialQuery(null);
          }}
          onSwap={handleSwapExercise}
          onDislike={handleDislikeExercise}
          onEdit={(id) => {
            setSwappingExerciseId(null);
            setEditingExerciseId(id);
          }}
        />
      ) : null}

      <ExercisePickerSheet
        visible={isExercisePickerVisible}
        onClose={() => setIsExercisePickerVisible(false)}
        onSelect={handleExercisePicked}
        onSelectMany={handleExercisesPicked}
        excludeNames={existingExerciseNames}
        themeMode={themeMode}
        userId={userId}
        accessToken={accessToken}
      />

      {/* Finish modal */}
      {showFinish ? (
        <WorkoutFinishModal
          exercises={exercises}
          elapsed={elapsed}
          onConfirm={handleFinish}
          onCancel={() => setShowFinish(false)}
          onAddExercise={
            canAddExercise
              ? () => {
                  setShowFinish(false);
                  handleBrowseExercises();
                }
              : undefined
          }
        />
      ) : null}

      {/* Coach sheet */}
      <CoachSheet
        messages={coachMessages}
        setMessages={setCoachMessages}
        visible={coachOpen}
        onClose={() => setCoachOpen(false)}
        workout={coachWorkoutContext}
        themeMode={themeMode}
        userId={userId}
        accessToken={accessToken}
        coachName={coachDisplayName}
        onOpenSuggestFeatures={onOpenSuggestFeatures}
        onApplySwap={handleCoachApplySwap}
      />

      {/* Form guide sheet */}
      {/* exerciseId omitted: workout exercise ids are local keys, not DB catalog ids; name-resolve is correct */}
      <ExerciseFormGuide
        exerciseName={formGuideTarget?.name ?? ""}
        exerciseNotes={formGuideTarget?.notes ?? null}
        visible={formGuideTarget !== null}
        onClose={() => setFormGuideTarget(null)}
        workoutId={session.sourceWorkoutId ?? undefined}
      />

      <WarmUpCalculatorSheet
        exercise={warmUpExercise}
        isPro={isPro}
        onClose={() => setWarmUpExerciseId(null)}
        onInsert={handleWarmUpInsert}
        onPromptUpgrade={() => promptUpgrade("warmup_calculator")}
        userId={userId}
        visible={warmUpExerciseId != null}
        weightUnit={sessionWeightUnit}
      />

      <PlateCalculatorSheet
        onClose={() => setPlateCalculatorVisible(false)}
        suggestedTotalWeight={suggestedPlateTotalWeight}
        unit={plateCalculatorUnit}
        userId={userId}
        visible={plateCalculatorVisible}
      />
    </View>
  );
}

// ─── Empty / finished heroes ──────────────────────────────────────────────────

function EmptyWorkoutStartHero({
  onAddExercise,
}: {
  onAddExercise: () => void;
}) {
  const C = darkColors;
  return (
    <View style={emptyHeroStyles.container}>
      <Ionicons
        color={C.primary}
        name="barbell-outline"
        size={26}
        style={emptyHeroStyles.icon}
      />
      <Text style={emptyHeroStyles.eyebrow} translate={false}>
        Quick start
      </Text>
      <Text style={emptyHeroStyles.title} translate={false}>
        Add an exercise
      </Text>
      <Text style={emptyHeroStyles.body} translate={false}>
        Pick an exercise and start logging.
      </Text>
      <Pressable
        onPress={onAddExercise}
        style={({ pressed }) => [
          emptyHeroStyles.button,
          pressed && emptyHeroStyles.buttonPressed,
        ]}
      >
        <Text style={emptyHeroStyles.buttonText} translate={false}>
          Add exercise
        </Text>
      </Pressable>
    </View>
  );
}

function FinishedHero({
  onFinish,
  onAddExercise,
}: {
  onFinish: () => void;
  onAddExercise?: () => void;
}) {
  const C = darkColors;
  return (
    <View style={heroStyles.container}>
      <View style={heroStyles.circle}>
        <Text style={heroStyles.checkmark}>✓</Text>
      </View>
      <Text style={heroStyles.heading}>All sets done</Text>
      <Text style={heroStyles.subtitle}>
        Add another movement to keep going, or finish and save your session.
      </Text>
      {onAddExercise ? (
        <Pressable onPress={onAddExercise} style={heroStyles.button}>
          <Text style={heroStyles.buttonText} translate={false}>
            Add another exercise
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={onFinish}
        style={onAddExercise ? heroStyles.secondaryButton : heroStyles.button}
      >
        <Text
          style={
            onAddExercise ? heroStyles.secondaryButtonText : heroStyles.buttonText
          }
        >
          Finish workout
        </Text>
      </Pressable>
    </View>
  );
}

const C = darkColors;

const emptyHeroStyles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingBottom: 20,
    gap: 6,
  },
  icon: {
    marginBottom: 6,
    opacity: 0.92,
  },
  eyebrow: {
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 1.1,
    textTransform: "uppercase",
    color: C.primary,
  },
  title: {
    fontFamily: F.black,
    fontSize: 22,
    letterSpacing: -0.4,
    color: C.textPrimary,
    textAlign: "center",
  },
  body: {
    fontFamily: F.regular,
    fontSize: 14,
    lineHeight: 20,
    color: C.textMuted,
    textAlign: "center",
    maxWidth: 260,
    marginBottom: 10,
  },
  button: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: C.primary,
  },
  buttonPressed: {
    opacity: 0.9,
  },
  buttonText: {
    fontFamily: F.bold,
    fontSize: 15,
    color: "#fff",
  },
});

const heroStyles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    padding: 24,
  },
  circle: {
    width: 84,
    height: 84,
    borderRadius: 999,
    backgroundColor: C.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 8,
  },
  checkmark: {
    fontSize: 36,
    color: "#fff",
    fontFamily: F.bold,
  },
  heading: {
    fontFamily: F.black,
    fontSize: 26,
    letterSpacing: -0.5,
    color: C.textPrimary,
    textAlign: "center",
  },
  subtitle: {
    fontFamily: F.regular,
    fontSize: 14,
    color: C.textMuted,
    textAlign: "center",
    maxWidth: 240,
  },
  button: {
    marginTop: 8,
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: C.primary,
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.4,
    shadowRadius: 15,
    elevation: 6,
  },
  buttonText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.2,
    color: "#fff",
  },
  secondaryButton: {
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: C.surfaceMuted,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  secondaryButtonText: {
    fontFamily: F.bold,
    fontSize: 15,
    letterSpacing: 0.2,
    color: C.textPrimary,
  },
});

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: darkColors.background,
  },
  mainColumn: {
    flex: 1,
  },
  strip: {
    marginTop: 4,
    marginBottom: 6,
  },
  stackArea: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
    position: "relative",
  },
});

export default ActiveWorkoutScreen;
