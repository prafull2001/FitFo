/**
 * Full cardio session engine — replaces the bare stopwatch cardio timers.
 *
 * Two ways in, picked on the setup screen (quick log is the default — most
 * members are on gym machines and just want the session recorded in seconds;
 * live GPS tracking is one tap away for outdoor runs and rides):
 *
 *   quick log — pick the activity, minutes (presets or custom), intensity /
 *               machine level, optional details (distance, calories, avg HR,
 *               stroke rate, notes), done. On iOS, recent Apple Health / Apple
 *               Watch / WHOOP-recorded workouts can be tapped to prefill
 *               everything.
 *   live      — Strava-style tracking: elapsed time, GPS distance, current +
 *               average pace (speed for cycling), live calorie estimate,
 *               splits, a route trace, stroke-rate target for rowing; then an
 *               editable summary (avg HR prefills from Apple Health, which
 *               covers Apple Watch and WHOOP HR) before saving.
 *
 * Used by both the general Log Cardio flow (LogCardioModal) and the coaching
 * prescribed-cardio timer (CardioTimerScreen, which stays live-first for
 * coach-prescribed outdoor work).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import { useKeepAwake } from "expo-keep-awake";
import Svg, { Circle, Polyline } from "react-native-svg";

import { Text, TextInput } from "../LocalizedText";
import { useScreenBottomInset, useScreenTopInset } from "../../lib/appInsets";
import {
  fetchAverageHeartRateBetween,
  fetchRecentAppleHealthWorkouts,
  getAppleHealthStatus,
  type AppleHealthWorkoutSummary,
} from "../../lib/appleHealthService";
import {
  cardioLocationTracker,
  type TrackerSnapshot,
} from "../../lib/cardio/cardioLocationTracker";
import {
  averagePaceSecPerUnit,
  CARDIO_MODALITY_PROFILES,
  compactRoute,
  estimateCalories,
  formatDistance,
  formatDuration,
  formatPace,
  formatSpeed,
  normalizeModalityKey,
  paceSecPerUnit,
  paceUnitLabel,
  profileForModality,
  speedUnitLabel,
  type CardioIntensity,
  type DistanceUnit,
} from "../../lib/cardio/cardioMetrics";
import type { RecentCardioSession } from "../../lib/cardio/cardioCompletedWorkout";
import { F } from "../../lib/fonts";
import { monotonicNowMs } from "../../lib/monotonicClock";
import { openAppPermissionSettings } from "../../lib/openAppPermissionSettings";
import { getTheme, type ThemeMode } from "../../theme";

export interface CardioSessionResult {
  modality: string;
  /** Athlete-editable session title, e.g. "Morning Row" (Strava-style). */
  title?: string;
  durationMin: number;
  activeSeconds: number;
  distance?: number;
  distanceUnit?: DistanceUnit;
  calories?: number;
  avgHr?: number;
  intensity?: CardioIntensity;
  strokeRate?: number;
  notes?: string;
  metrics?: Record<string, unknown>;
  route?: Array<[number, number]>;
  source: "gps" | "timer" | "manual" | "healthkit";
  /** Wall-clock window of the session (persisted stamps stay Date.now-based). */
  startedAtMs: number;
  endedAtMs: number;
}

export interface PrescribedCardioConfig {
  modality: string;
  allowModalityChange?: boolean;
  goalMin?: number;
  notes?: string;
}

interface Props {
  themeMode?: ThemeMode;
  bodyWeightLbs?: number | null;
  /** Coach-prescribed session (locks the modality unless the coach allows). */
  prescribed?: PrescribedCardioConfig | null;
  isSaving?: boolean;
  saveLabel?: string;
  /** Which setup mode to open on. Defaults to the gym-friendly quick log. */
  defaultMode?: SessionMode;
  /**
   * Gym-cardio experience: hide GPS/live tracking, lead with a machine picker
   * (treadmill, stair climber, bike, rower…), and lean on machine settings +
   * intensity instead of outdoor pace/route. Built for members who do all of
   * their cardio on gym equipment.
   */
  gymFirst?: boolean;
  /** Recent sessions for one-tap repeat on the quick-log setup screen. */
  recentSessions?: RecentCardioSession[];
  onCancel: () => void;
  onFinish: (result: CardioSessionResult) => void;
}

type Phase = "setup" | "live" | "summary";
type SessionMode = "quick" | "live";

const BIKE_MAX_SPEED_MPS = 27; // ~60 mph teleport guard for cycling
const FOOT_MAX_SPEED_MPS = 12.5;
const QUICK_MINUTE_PRESETS = [15, 30, 45, 60];

/**
 * Gym equipment, in the order members reach for it. Labels are stored verbatim
 * as the modality; `normalizeModalityKey` maps them onto the underlying MET
 * profile (e.g. Treadmill → run, Stair climber → stair_climber) for calories.
 */
/** Strava-style auto title: time of day + sport ("Morning Row"). */
export function defaultCardioTitle(startMs: number | null, sportLabel: string): string {
  const hour = new Date(startMs ?? Date.now()).getHours();
  const daypart =
    hour >= 5 && hour < 11
      ? "Morning"
      : hour >= 11 && hour < 14
        ? "Lunch"
        : hour >= 14 && hour < 17
          ? "Afternoon"
          : hour >= 17 && hour < 21
            ? "Evening"
            : "Night";
  return `${daypart} ${sportLabel}`;
}

const GYM_MACHINES: { label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { label: "Treadmill", icon: "speedometer-outline" },
  { label: "Incline walk", icon: "walk-outline" },
  { label: "Stair climber", icon: "trending-up-outline" },
  { label: "Elliptical", icon: "fitness-outline" },
  { label: "Bike", icon: "bicycle-outline" },
  { label: "Rower", icon: "fitness-outline" },
  { label: "Other machine", icon: "ellipse-outline" },
];

export function CardioSessionScreen({
  themeMode = "dark",
  bodyWeightLbs = null,
  prescribed = null,
  isSaving = false,
  saveLabel = "Save session",
  defaultMode = "quick",
  gymFirst = false,
  recentSessions = [],
  onCancel,
  onFinish,
}: Props) {
  const theme = getTheme(themeMode);
  const c = theme.colors;
  const isDark = themeMode === "dark";
  const inkOnPrimary = isDark ? "#1a1208" : "#fff";
  const s = useMemo(() => createStyles(theme, isDark), [theme, isDark]);
  const topInset = useScreenTopInset(8);
  const bottomInset = useScreenBottomInset(16);

  useKeepAwake();

  const [phase, setPhase] = useState<Phase>("setup");
  // Gym-cardio members always quick-log — GPS/live tracking is meaningless on a
  // treadmill or stair climber.
  const [sessionMode, setSessionMode] = useState<SessionMode>(
    gymFirst ? "quick" : defaultMode,
  );
  const [modalityText, setModalityText] = useState(
    prescribed?.modality ?? (gymFirst ? "Treadmill" : "run"),
  );
  const modalityKey = normalizeModalityKey(modalityText);
  const profile = profileForModality(modalityText);
  const [unit, setUnit] = useState<DistanceUnit>("mi");
  const [gpsEnabled, setGpsEnabled] = useState<boolean>(profile.gps);
  const [gpsDeclined, setGpsDeclined] = useState(false);
  const [goalMin, setGoalMin] = useState<number>(
    prescribed ? Math.min(Math.max(prescribed.goalMin ?? 20, 5), 360) : 0,
  );
  const [strokeTarget, setStrokeTarget] = useState(22);

  // Quick-log fields.
  const [quickMinutes, setQuickMinutes] = useState<number | null>(30);
  const [quickCustomStr, setQuickCustomStr] = useState("");
  const [machineLevel, setMachineLevel] = useState("");
  const [showQuickDetails, setShowQuickDetails] = useState(false);
  const [healthWorkouts, setHealthWorkouts] = useState<AppleHealthWorkoutSummary[]>([]);
  const importedHealthRef = useRef<AppleHealthWorkoutSummary | null>(null);

  // Active-time clock: accumulated ms + a monotonic anchor while running.
  const accumulatedMsRef = useRef(0);
  const resumeAnchorRef = useRef<number | null>(null);
  const sessionStartWallRef = useRef<number | null>(null);
  const [running, setRunning] = useState(false);
  const [, setClockTick] = useState(0);

  const [tracker, setTracker] = useState<TrackerSnapshot | null>(null);
  const trackerRef = useRef<TrackerSnapshot | null>(null);
  const gpsActiveRef = useRef(false);

  // Summary / detail edit fields (shared by quick log and live summary).
  const [distanceStr, setDistanceStr] = useState("");
  const [caloriesStr, setCaloriesStr] = useState("");
  const [avgHrStr, setAvgHrStr] = useState("");
  const [strokeRateStr, setStrokeRateStr] = useState("");
  const [intensity, setIntensity] = useState<CardioIntensity>("moderate");
  const [notes, setNotes] = useState("");
  const [sessionTitle, setSessionTitle] = useState("");
  const hrSourceRef = useRef<string | null>(null);

  const activeSeconds = useCallback(() => {
    const runningMs =
      resumeAnchorRef.current != null
        ? monotonicNowMs() - resumeAnchorRef.current
        : 0;
    return Math.max(0, Math.floor((accumulatedMsRef.current + runningMs) / 1000));
  }, []);

  useEffect(() => {
    if (phase !== "live" || !running) return;
    const id = setInterval(() => setClockTick((n) => n + 1), 500);
    // The interval is throttled/suspended in the background; bump immediately
    // on foreground so the clock snaps to the right value instead of showing
    // the pre-background time for up to a tick.
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setClockTick((n) => n + 1);
      }
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [phase, running]);

  useEffect(() => {
    if (phase !== "live" || !gpsActiveRef.current) return;
    return cardioLocationTracker.subscribe((snap) => {
      trackerRef.current = snap;
      setTracker(snap);
    });
  }, [phase]);

  // Recent Apple Health / Watch / WHOOP-recorded workouts for one-tap prefill.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if ((await getAppleHealthStatus()) !== "connected") return;
        const workouts = await fetchRecentAppleHealthWorkouts(2, 12);
        if (cancelled) return;
        setHealthWorkouts(
          workouts.filter((w) => w.durationMinutes >= 3).slice(0, 5),
        );
      } catch {
        // Prefill strip is best-effort only.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Never leave an OS location session running if this screen unmounts mid-session.
  useEffect(
    () => () => {
      if (gpsActiveRef.current) {
        gpsActiveRef.current = false;
        void cardioLocationTracker.stop();
      }
    },
    [],
  );

  const modalityLocked = Boolean(prescribed) && !prescribed?.allowModalityChange;
  const wantsGps =
    (profile.gps || profile.gpsOptional) && gpsEnabled && !gpsDeclined;

  const beginLive = useCallback(() => {
    accumulatedMsRef.current = 0;
    resumeAnchorRef.current = monotonicNowMs();
    sessionStartWallRef.current = Date.now();
    setRunning(true);
    setPhase("live");
  }, []);

  const activateGpsAndBeginLive = useCallback(async (): Promise<boolean> => {
    const result = await cardioLocationTracker.start({
      splitUnit: unit,
      maxSpeedMps: modalityKey === "bike" ? BIKE_MAX_SPEED_MPS : FOOT_MAX_SPEED_MPS,
    });
    if (!result.granted) {
      return false;
    }
    gpsActiveRef.current = true;
    trackerRef.current = cardioLocationTracker.getSnapshot();
    setTracker(trackerRef.current);
    beginLive();
    return true;
  }, [beginLive, modalityKey, unit]);

  const promptLocationAccess = useCallback(() => {
    Alert.alert(
      "Location is off",
      "Fitfo needs location to track distance and your route. You'll land on Fitfo in Settings — tap Location, then While Using the App.",
      [
        {
          text: "Allow location",
          onPress: () => {
            void (async () => {
              const current = await Location.getForegroundPermissionsAsync();
              if (current.status !== "granted" && current.canAskAgain) {
                const requested = await Location.requestForegroundPermissionsAsync();
                if (requested.granted && (await activateGpsAndBeginLive())) {
                  return;
                }
              }
              if (await activateGpsAndBeginLive()) {
                return;
              }
              await openAppPermissionSettings();
            })();
          },
        },
        {
          text: "Track time only",
          onPress: () => {
            setGpsDeclined(true);
            beginLive();
          },
        },
        { text: "Cancel", style: "cancel" },
      ],
    );
  }, [activateGpsAndBeginLive, beginLive]);

  const startSession = useCallback(async () => {
    if (!modalityText.trim()) {
      Alert.alert("Pick an activity", "Choose what kind of cardio you're doing.");
      return;
    }
    if (!wantsGps) {
      beginLive();
      return;
    }
    if (await activateGpsAndBeginLive()) {
      return;
    }
    promptLocationAccess();
  }, [activateGpsAndBeginLive, beginLive, modalityText, promptLocationAccess, wantsGps]);

  const pauseResume = useCallback(() => {
    if (running) {
      if (resumeAnchorRef.current != null) {
        accumulatedMsRef.current += monotonicNowMs() - resumeAnchorRef.current;
        resumeAnchorRef.current = null;
      }
      if (gpsActiveRef.current) cardioLocationTracker.pause();
      setRunning(false);
    } else {
      resumeAnchorRef.current = monotonicNowMs();
      if (gpsActiveRef.current) cardioLocationTracker.resume();
      setRunning(true);
    }
  }, [running]);

  const goToSummary = useCallback(async () => {
    if (resumeAnchorRef.current != null) {
      accumulatedMsRef.current += monotonicNowMs() - resumeAnchorRef.current;
      resumeAnchorRef.current = null;
    }
    setRunning(false);
    let finalSnap = trackerRef.current;
    if (gpsActiveRef.current) {
      gpsActiveRef.current = false;
      finalSnap = await cardioLocationTracker.stop();
      trackerRef.current = finalSnap;
      setTracker(finalSnap);
    }
    const sec = activeSeconds();
    const gpsMeters = finalSnap?.distanceMeters ?? 0;
    setDistanceStr(gpsMeters > 15 ? formatDistance(gpsMeters, unit) : "");
    setCaloriesStr(
      String(
        estimateCalories({
          modality: modalityText,
          activeSeconds: sec,
          intensity,
          bodyWeightLbs,
        }),
      ),
    );
    if (profile.strokeRate) setStrokeRateStr(String(strokeTarget));
    setSessionTitle((prev) =>
      prev.trim()
        ? prev
        : defaultCardioTitle(sessionStartWallRef.current, profile.label),
    );
    setPhase("summary");

    // Prefill avg HR from Apple Health — covers Apple Watch and WHOOP, both of
    // which write heart-rate samples into HealthKit. Best-effort; iOS only.
    const startWall = sessionStartWallRef.current;
    if (startWall != null) {
      void fetchAverageHeartRateBetween(startWall, Date.now()).then((bpm) => {
        if (bpm != null) {
          hrSourceRef.current = "apple_health";
          setAvgHrStr((prev) => (prev.trim() ? prev : String(bpm)));
        }
      });
    }
  }, [
    activeSeconds,
    bodyWeightLbs,
    intensity,
    modalityText,
    profile.strokeRate,
    strokeTarget,
    unit,
  ]);

  const confirmFinish = useCallback(() => {
    const sec = activeSeconds();
    if (sec < 5) {
      Alert.alert("Too short", "Run the timer for a few seconds before finishing.");
      return;
    }
    void goToSummary();
  }, [activeSeconds, goToSummary]);

  const confirmLeave = useCallback(() => {
    if (phase === "setup") {
      onCancel();
      return;
    }
    Alert.alert("Discard this session?", "Your time and distance will be lost.", [
      { text: "Keep going", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => {
          if (gpsActiveRef.current) {
            gpsActiveRef.current = false;
            void cardioLocationTracker.stop();
          }
          onCancel();
        },
      },
    ]);
  }, [onCancel, phase]);

  const applyHealthWorkout = useCallback(
    (workout: AppleHealthWorkoutSummary) => {
      importedHealthRef.current = workout;
      const key = normalizeModalityKey(workout.activityName);
      if (!modalityLocked) setModalityText(key);
      setQuickMinutes(null);
      setQuickCustomStr(String(workout.durationMinutes));
      if (workout.distanceMeters != null && workout.distanceMeters > 30) {
        setDistanceStr(formatDistance(workout.distanceMeters, unit));
      }
      if (workout.activeCaloriesKcal != null && workout.activeCaloriesKcal > 0) {
        setCaloriesStr(String(workout.activeCaloriesKcal));
      }
      setShowQuickDetails(true);
      const startMs = Date.parse(workout.startIso);
      const endMs = Date.parse(workout.endIso);
      if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        void fetchAverageHeartRateBetween(startMs, endMs).then((bpm) => {
          if (bpm != null) {
            hrSourceRef.current = "apple_health";
            setAvgHrStr(String(bpm));
          }
        });
      }
    },
    [modalityLocked, unit],
  );

  const submitQuickLog = useCallback(() => {
    if (!modalityText.trim()) {
      Alert.alert("Pick an activity", "Choose what kind of cardio you're doing.");
      return;
    }
    const minutes = quickMinutes ?? parseIntSafe(quickCustomStr);
    if (minutes == null || minutes < 1 || minutes > 24 * 60) {
      Alert.alert("How long was it?", "Enter the session length in minutes.");
      return;
    }

    const imported = importedHealthRef.current;
    const distance = parseLocaleFloat(distanceStr);
    const calories = parseIntSafe(caloriesStr);
    const avgHr = parseIntSafe(avgHrStr);
    const strokeRate = parseIntSafe(strokeRateStr);

    const metrics: Record<string, unknown> = { active_seconds: minutes * 60 };
    if (machineLevel.trim()) metrics.machine_level = machineLevel.trim().slice(0, 40);
    if (strokeRate != null) metrics.stroke_rate_spm = strokeRate;
    if (hrSourceRef.current) metrics.hr_source = hrSourceRef.current;
    if (imported) {
      metrics.imported_from = "apple_health";
      if (imported.sourceName) metrics.imported_source = imported.sourceName.slice(0, 60);
    }

    const importedStartMs = imported ? Date.parse(imported.startIso) : NaN;
    const importedEndMs = imported ? Date.parse(imported.endIso) : NaN;
    const endedAtMs = Number.isFinite(importedEndMs) ? importedEndMs : Date.now();
    const startedAtMs = Number.isFinite(importedStartMs)
      ? importedStartMs
      : endedAtMs - minutes * 60_000;

    onFinish({
      modality: modalityText.trim(),
      durationMin: minutes,
      activeSeconds: minutes * 60,
      distance: distance != null && distance > 0 ? Math.min(distance, 500) : undefined,
      distanceUnit: distance != null && distance > 0 ? unit : undefined,
      // No calories entered → leave undefined so the server estimates from
      // MET × body weight × minutes.
      calories: calories != null ? Math.min(calories, 5000) : undefined,
      avgHr: avgHr != null && avgHr >= 40 && avgHr <= 240 ? avgHr : undefined,
      intensity,
      strokeRate: strokeRate ?? undefined,
      notes: notes.trim() || undefined,
      metrics,
      source: imported ? "healthkit" : "manual",
      startedAtMs,
      endedAtMs,
    });
  }, [
    avgHrStr,
    caloriesStr,
    distanceStr,
    intensity,
    machineLevel,
    modalityText,
    notes,
    onFinish,
    quickCustomStr,
    quickMinutes,
    strokeRateStr,
    unit,
  ]);

  const save = useCallback(() => {
    const sec = Math.max(5, activeSeconds());
    const snap = trackerRef.current;
    const usedGps = Boolean(snap && snap.distanceMeters > 15);

    const distance = parseLocaleFloat(distanceStr);
    const calories = parseIntSafe(caloriesStr);
    const avgHr = parseIntSafe(avgHrStr);
    const strokeRate = parseIntSafe(strokeRateStr);

    const metrics: Record<string, unknown> = {
      active_seconds: sec,
      gps: usedGps,
    };
    if (usedGps && snap) {
      const avgPace = averagePaceSecPerUnit(snap.distanceMeters, sec, unit);
      if (avgPace != null) {
        metrics.avg_pace_sec = Math.round(avgPace);
        metrics.pace_unit = unit;
      }
      if (snap.elevationGainM > 1) {
        metrics.elevation_gain_m = Math.round(snap.elevationGainM);
      }
      if (snap.splits.length) {
        metrics.split_unit = snap.splitUnit;
        metrics.splits = snap.splits.map((sp) => ({
          unit: sp.unit,
          duration_sec: Math.round(sp.durationSec),
        }));
      }
    }
    if (strokeRate != null) metrics.stroke_rate_spm = strokeRate;
    if (goalMin > 0) metrics.goal_min = goalMin;
    if (hrSourceRef.current) metrics.hr_source = hrSourceRef.current;

    const endedAtMs = Date.now();
    const startedAtMs = sessionStartWallRef.current ?? endedAtMs - sec * 1000;

    onFinish({
      modality: modalityText.trim(),
      title: sessionTitle.trim() || undefined,
      durationMin: Math.max(1, Math.round(sec / 60)),
      activeSeconds: sec,
      distance: distance != null && distance > 0 ? Math.min(distance, 500) : undefined,
      distanceUnit: distance != null && distance > 0 ? unit : undefined,
      calories: calories != null ? Math.min(calories, 5000) : undefined,
      avgHr: avgHr != null && avgHr >= 40 && avgHr <= 240 ? avgHr : undefined,
      intensity,
      strokeRate: strokeRate ?? undefined,
      notes: notes.trim() || undefined,
      metrics,
      route:
        usedGps && snap && snap.points.length > 1
          ? compactRoute(snap.points)
          : undefined,
      source: usedGps ? "gps" : "timer",
      startedAtMs,
      endedAtMs,
    });
  }, [
    activeSeconds,
    avgHrStr,
    caloriesStr,
    distanceStr,
    goalMin,
    intensity,
    modalityText,
    notes,
    onFinish,
    sessionTitle,
    strokeRateStr,
    unit,
  ]);

  const sec = activeSeconds();
  const liveCalories = estimateCalories({
    modality: modalityText,
    activeSeconds: sec,
    intensity,
    bodyWeightLbs,
  });

  return (
    <View style={[s.root, { paddingTop: topInset, paddingBottom: bottomInset }]}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" hitSlop={12} onPress={confirmLeave}>
          <Ionicons
            name={phase === "setup" ? "close" : "chevron-back"}
            size={26}
            color={c.textPrimary}
          />
        </Pressable>
        <Text style={s.headerLabel}>
          {phase === "summary" ? "Save cardio" : "Cardio"}
        </Text>
        {phase === "live" && wantsGps && tracker ? (
          <View style={s.gpsBadge}>
            <View
              style={[
                s.gpsDot,
                {
                  backgroundColor:
                    tracker.gpsSignal === "good"
                      ? "#2ecc71"
                      : tracker.gpsSignal === "weak"
                        ? "#f5a623"
                        : c.textMuted,
                },
              ]}
            />
            <Text style={s.gpsText} translate={false}>
              GPS
            </Text>
          </View>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </View>

      {phase === "setup"
        ? renderSetup()
        : phase === "live"
          ? renderLive()
          : renderSummary()}
    </View>
  );

  function renderModalityPicker() {
    if (modalityLocked) return null;
    if (gymFirst) {
      return (
        <>
          <Text style={s.label}>Select your machine</Text>
          <View style={s.chipGrid}>
            {GYM_MACHINES.map((item) => {
              const on = modalityText.trim().toLowerCase() === item.label.toLowerCase();
              return (
                <Pressable
                  key={item.label}
                  onPress={() => setModalityText(item.label)}
                  style={[s.chip, on ? s.chipOn : null]}
                >
                  <Ionicons
                    name={item.icon}
                    size={15}
                    color={on ? inkOnPrimary : c.textSecondary}
                  />
                  <Text style={[s.chipText, on ? s.chipTextOn : null]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      );
    }
    if (prescribed?.allowModalityChange) {
      return (
        <TextInput
          value={modalityText}
          onChangeText={setModalityText}
          placeholder="Choose cardio modality"
          placeholderTextColor={c.textMuted}
          style={s.modalityInput}
        />
      );
    }
    return (
      <>
        <Text style={s.label}>Pick your cardio</Text>
        <View style={s.chipGrid}>
          {CARDIO_MODALITY_PROFILES.map((item) => {
            const on = modalityKey === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  setModalityText(item.id);
                  setGpsEnabled(item.gps);
                  setGpsDeclined(false);
                }}
                style={[s.chip, on ? s.chipOn : null]}
              >
                <Ionicons
                  name={item.icon}
                  size={15}
                  color={on ? inkOnPrimary : c.textSecondary}
                />
                <Text style={[s.chipText, on ? s.chipTextOn : null]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </>
    );
  }

  function renderIntensityChips() {
    return (
      <View style={s.intensityRow}>
        {(["easy", "moderate", "hard"] as CardioIntensity[]).map((level) => {
          const on = intensity === level;
          return (
            <Pressable
              key={level}
              onPress={() => setIntensity(level)}
              style={[s.intensityChip, on ? s.chipOn : null]}
            >
              <Text style={[s.chipText, on ? s.chipTextOn : null]}>
                {level === "easy" ? "Easy" : level === "moderate" ? "Moderate" : "Hard"}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  function renderDetailFields(includeDistance: boolean) {
    return (
      <>
        {includeDistance ? (
          <View style={s.fieldRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>Distance</Text>
              <TextInput
                value={distanceStr}
                onChangeText={setDistanceStr}
                keyboardType="decimal-pad"
                placeholder="0.0"
                placeholderTextColor={c.textMuted}
                style={s.fieldInput}
              />
            </View>
            <View style={s.unitToggle}>
              {(["mi", "km"] as DistanceUnit[]).map((u) => {
                const on = unit === u;
                return (
                  <Pressable
                    key={u}
                    onPress={() => {
                      if (u === unit) return;
                      const snap = trackerRef.current;
                      const usedGps = Boolean(snap && snap.distanceMeters > 15);
                      if (usedGps && snap) {
                        setDistanceStr(formatDistance(snap.distanceMeters, u));
                      } else {
                        const parsed = parseLocaleFloat(distanceStr);
                        if (parsed != null) {
                          // Manual entry: convert the number the user typed.
                          const meters = parsed * (unit === "mi" ? 1609.344 : 1000);
                          setDistanceStr(formatDistance(meters, u));
                        }
                      }
                      setUnit(u);
                    }}
                    style={[s.unitBtn, on ? s.unitBtnOn : null]}
                  >
                    <Text style={[s.unitText, on ? s.unitTextOn : null]} translate={false}>
                      {u}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <View style={s.fieldGrid}>
          <View style={s.fieldHalf}>
            <Text style={s.label}>Calories</Text>
            <TextInput
              value={caloriesStr}
              onChangeText={setCaloriesStr}
              keyboardType="number-pad"
              placeholder="auto"
              placeholderTextColor={c.textMuted}
              style={s.fieldInput}
            />
          </View>
          <View style={s.fieldHalf}>
            <Text style={s.label}>Avg heart rate</Text>
            <TextInput
              value={avgHrStr}
              onChangeText={setAvgHrStr}
              keyboardType="number-pad"
              placeholder="—"
              placeholderTextColor={c.textMuted}
              style={s.fieldInput}
            />
          </View>
        </View>

        {profile.strokeRate ? (
          <View style={s.fieldHalf}>
            <Text style={s.label}>Avg stroke rate (s/m)</Text>
            <TextInput
              value={strokeRateStr}
              onChangeText={setStrokeRateStr}
              keyboardType="number-pad"
              placeholder="22"
              placeholderTextColor={c.textMuted}
              style={s.fieldInput}
            />
          </View>
        ) : null}

        <Text style={s.label}>Notes</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          placeholder="How did it feel?"
          placeholderTextColor={c.textMuted}
          style={[s.fieldInput, s.notesInput]}
          multiline
        />
      </>
    );
  }

  function applyRecentSession(recent: RecentCardioSession) {
    setModalityText(recent.modality);
    if (QUICK_MINUTE_PRESETS.includes(recent.minutes)) {
      setQuickMinutes(recent.minutes);
      setQuickCustomStr("");
    } else {
      setQuickMinutes(null);
      setQuickCustomStr(String(recent.minutes));
    }
  }

  function renderQuickSetup() {
    const customActive = quickMinutes == null;
    return (
      <>
        {recentSessions.length && !prescribed ? (
          <View style={s.recentStrip}>
            <View style={s.healthStripHeader}>
              <Ionicons name="repeat-outline" size={18} color={c.primary} />
              <Text style={s.healthStripTitle}>Repeat a recent session</Text>
            </View>
            <View style={s.recentChipRow}>
              {recentSessions.map((recent) => {
                const on =
                  modalityText === recent.modality &&
                  (quickMinutes === recent.minutes ||
                    (quickMinutes == null &&
                      parseIntSafe(quickCustomStr) === recent.minutes));
                return (
                  <Pressable
                    key={recent.label}
                    accessibilityRole="button"
                    accessibilityLabel={`Repeat ${recent.label}`}
                    onPress={() => applyRecentSession(recent)}
                    style={[s.recentChip, on ? s.chipOn : null]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[s.chipText, on ? s.chipTextOn : null]}
                      translate={false}
                    >
                      {recent.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {healthWorkouts.length ? (
          <View style={s.healthStrip}>
            <View style={s.healthStripHeader}>
              <Ionicons name="heart-circle-outline" size={18} color={c.primary} />
              <Text style={s.healthStripTitle}>From Apple Health</Text>
            </View>
            {healthWorkouts.map((w) => {
              const on = importedHealthRef.current?.id === w.id;
              return (
                <Pressable
                  key={w.id}
                  onPress={() => applyHealthWorkout(w)}
                  style={[s.healthRow, on ? s.healthRowOn : null]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={s.healthRowTitle} translate={false}>
                      {w.activityName} · {w.durationMinutes} min
                    </Text>
                    <Text style={s.healthRowSub} translate={false}>
                      {[
                        w.activeCaloriesKcal != null ? `${w.activeCaloriesKcal} kcal` : null,
                        w.distanceMeters != null && w.distanceMeters > 30
                          ? `${formatDistance(w.distanceMeters, unit)} ${unit}`
                          : null,
                        w.sourceName,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                  <Ionicons
                    name={on ? "checkmark-circle" : "add-circle-outline"}
                    size={22}
                    color={on ? c.primary : c.textMuted}
                  />
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <Text style={s.label}>Minutes</Text>
        <View style={s.minutesRow}>
          {QUICK_MINUTE_PRESETS.map((m) => {
            const on = quickMinutes === m;
            return (
              <Pressable
                key={m}
                onPress={() => setQuickMinutes(m)}
                style={[s.minuteChip, on ? s.chipOn : null]}
              >
                <Text style={[s.chipText, on ? s.chipTextOn : null]} translate={false}>
                  {m}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => setQuickMinutes(null)}
            style={[s.minuteChip, customActive ? s.chipOn : null]}
          >
            <Text style={[s.chipText, customActive ? s.chipTextOn : null]}>
              Custom
            </Text>
          </Pressable>
        </View>
        {customActive ? (
          <TextInput
            value={quickCustomStr}
            onChangeText={setQuickCustomStr}
            keyboardType="number-pad"
            placeholder="Minutes"
            placeholderTextColor={c.textMuted}
            style={s.fieldInput}
          />
        ) : null}

        <Text style={s.label}>{gymFirst ? "Machine settings" : "Intensity / level"}</Text>
        {gymFirst ? null : renderIntensityChips()}
        <TextInput
          value={machineLevel}
          onChangeText={setMachineLevel}
          placeholder={
            gymFirst
              ? "Speed, incline, level, resistance…"
              : "Machine setting (e.g. incline 8)"
          }
          placeholderTextColor={c.textMuted}
          style={s.fieldInput}
        />
        {gymFirst ? (
          <>
            <Text style={s.label}>Intensity</Text>
            {renderIntensityChips()}
          </>
        ) : null}

        <Pressable
          style={s.detailsToggle}
          onPress={() => setShowQuickDetails((v) => !v)}
        >
          <Text style={s.detailsToggleText}>
            {showQuickDetails ? "Hide details" : "Add details"}
          </Text>
          <Ionicons
            name={showQuickDetails ? "chevron-up" : "chevron-down"}
            size={16}
            color={c.textSecondary}
          />
        </Pressable>
        {showQuickDetails ? renderDetailFields(profile.manualDistance) : null}
      </>
    );
  }

  function renderLiveSetup() {
    const gpsOn = wantsGps;
    return (
      <>
        {/* Strava-style record stage: the zeroed stat block you're about to
            fill, so starting feels like stepping onto the start line. */}
        <View style={s.recordStage}>
          <View style={s.recordStatBlock}>
            <Text style={s.recordStatLabel}>TIME</Text>
            <Text style={s.recordStatHero} translate={false}>
              00:00
            </Text>
          </View>
          {gpsOn ? (
            <>
              <View style={s.recordDivider} />
              <View style={s.recordStatPair}>
                <View style={s.recordStatHalf}>
                  <Text style={s.recordStatLabel} translate={false}>
                    DISTANCE ({unit})
                  </Text>
                  <Text style={s.recordStatBig} translate={false}>
                    0.00
                  </Text>
                </View>
                <View style={s.recordPairDivider} />
                <View style={s.recordStatHalf}>
                  <Text style={s.recordStatLabel} translate={false}>
                    {profile.speedBased
                      ? `AVG SPEED (${speedUnitLabel(unit)})`
                      : `AVG PACE (${paceUnitLabel(unit)})`}
                  </Text>
                  <Text style={s.recordStatBig} translate={false}>
                    --
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>

        <View style={s.recordOptionsRow}>
          {profile.gps || profile.gpsOptional ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                gpsOn ? "GPS on — tap to track time only" : "GPS off — tap to track your route"
              }
              onPress={() => {
                setGpsDeclined(false);
                setGpsEnabled((v) => !v);
              }}
              style={[s.recordOptionPill, gpsOn ? s.recordOptionPillOn : null]}
            >
              <Ionicons
                name={gpsOn ? "navigate" : "navigate-outline"}
                size={14}
                color={gpsOn ? c.primary : c.textMuted}
              />
              <Text
                style={[s.recordOptionText, gpsOn ? s.recordOptionTextOn : null]}
                translate={false}
              >
                {gpsOn ? "GPS" : "GPS off"}
              </Text>
            </Pressable>
          ) : (
            <View style={s.recordOptionPill}>
              <Ionicons name="stopwatch-outline" size={14} color={c.textMuted} />
              <Text style={s.recordOptionText}>Timer</Text>
            </View>
          )}

          <View style={s.unitToggle}>
            {(["mi", "km"] as DistanceUnit[]).map((u) => {
              const on = unit === u;
              return (
                <Pressable
                  key={u}
                  onPress={() => setUnit(u)}
                  style={[s.unitBtn, on ? s.unitBtnOn : null]}
                >
                  <Text style={[s.unitText, on ? s.unitTextOn : null]} translate={false}>
                    {u}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {prescribed ? (
          <View style={s.goalBlock}>
            <Text style={s.label}>Goal</Text>
            <View style={s.adjustRow}>
              {[
                { label: "−5", delta: -5 },
                { label: "−1", delta: -1 },
                { label: "+1", delta: 1 },
                { label: "+5", delta: 5 },
              ].map((btn) => (
                <Pressable
                  key={btn.label}
                  style={s.adjustBtn}
                  onPress={() =>
                    setGoalMin((g) => Math.min(Math.max((g || 20) + btn.delta, 5), 180))
                  }
                >
                  <Text style={s.adjustText} translate={false}>
                    {btn.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={s.goalValue} translate={false}>
              {formatDuration((goalMin || 20) * 60)}
            </Text>
          </View>
        ) : null}
      </>
    );
  }

  function renderSetup() {
    return (
      <>
        <ScrollView
          contentContainerStyle={s.setupContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {prescribed ? (
            <View style={s.prescribedCard}>
              <Ionicons name="clipboard-outline" size={18} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text style={s.prescribedTitle}>
                  {modalityLocked ? prescribed.modality : "Coach-prescribed cardio"}
                </Text>
                {prescribed.notes?.trim() ? (
                  <Text style={s.prescribedNotes}>{prescribed.notes.trim()}</Text>
                ) : null}
              </View>
            </View>
          ) : null}

          {gymFirst ? null : (
            <View style={s.modeToggle}>
              {(
                [
                  { id: "live", label: "Track live", icon: "navigate-outline" },
                  { id: "quick", label: "Quick log", icon: "create-outline" },
                ] as const
              ).map((m) => {
                const on = sessionMode === m.id;
                // Draw attention to Quick log even when it isn't the active tab —
                // it's the fastest way for gym-cardio members to log a session.
                const highlight = m.id === "quick" && !on;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setSessionMode(m.id)}
                    style={[s.modeBtn, on ? s.modeBtnOn : null, highlight ? s.modeBtnHighlight : null]}
                  >
                    <Ionicons
                      name={m.icon}
                      size={15}
                      color={on ? inkOnPrimary : highlight ? c.primary : c.textSecondary}
                    />
                    <Text
                      style={[
                        s.chipText,
                        on ? s.chipTextOn : null,
                        highlight ? s.chipTextHighlight : null,
                      ]}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {renderModalityPicker()}
          {sessionMode === "quick" ? renderQuickSetup() : renderLiveSetup()}
        </ScrollView>

        <View style={s.footerStack}>
          {sessionMode === "quick" ? (
            <>
              <Text style={s.footerHint}>
                Log a session you already finished — minutes, intensity, and optional
                distance or calories.
              </Text>
              <Pressable
                style={[s.primaryFull, isSaving ? s.btnDisabled : null]}
                onPress={submitQuickLog}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator color={inkOnPrimary} />
                ) : (
                  <>
                    <Ionicons name="checkmark" size={20} color={inkOnPrimary} />
                    <Text style={s.primaryText} translate={false}>
                      {gymFirst ? "Log cardio" : `Log ${profile.label.toLowerCase()}`}
                    </Text>
                  </>
                )}
              </Pressable>
            </>
          ) : (
            <>
              <Text style={s.footerHint}>
                {wantsGps
                  ? "Live distance, pace, splits, and your route — like a race day."
                  : "Starts your timer — you can add distance and details when you finish."}
              </Text>
              <View style={s.recordControlRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Start ${profile.label}`}
                  onPress={() => void startSession()}
                  style={({ pressed }) => [
                    s.recordCircle,
                    s.recordCirclePrimary,
                    pressed ? s.recordCirclePressed : null,
                  ]}
                >
                  <Text style={s.recordCircleLabel} translate={false}>
                    START
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </>
    );
  }

  function renderLive() {
    const gpsLive = wantsGps && tracker != null;
    const distanceMeters = tracker?.distanceMeters ?? 0;
    const currentPace = gpsLive
      ? paceSecPerUnit(tracker?.currentSpeedMps ?? null, unit)
      : null;
    const avgPace = gpsLive ? averagePaceSecPerUnit(distanceMeters, sec, unit) : null;

    return (
      <>
        <ScrollView
          contentContainerStyle={s.liveContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={s.liveTopRow}>
            <Text style={s.liveModality}>{profile.label}</Text>
            {goalMin > 0 ? (
              <Text style={s.goal} translate={false}>
                Goal {formatDuration(goalMin * 60)}
              </Text>
            ) : null}
            {!running ? <Text style={s.pausedBadge}>PAUSED</Text> : null}
          </View>

          {/* Strava-style stat stack: hairline-separated rows of huge numerals. */}
          <View style={s.recordStage}>
            <View style={s.recordStatBlock}>
              <Text style={s.recordStatLabel}>TIME</Text>
              <Text style={s.recordStatHero} translate={false}>
                {formatDuration(sec)}
              </Text>
            </View>

            {gpsLive ? (
              <>
                <View style={s.recordDivider} />
                <View style={s.recordStatBlock}>
                  <Text style={s.recordStatLabel} translate={false}>
                    DISTANCE ({unit})
                  </Text>
                  <Text style={s.recordStatHero} translate={false}>
                    {formatDistance(distanceMeters, unit)}
                  </Text>
                </View>
                <View style={s.recordDivider} />
                <View style={s.recordStatPair}>
                  <View style={s.recordStatHalf}>
                    <Text style={s.recordStatLabel} translate={false}>
                      {profile.speedBased
                        ? `SPEED (${speedUnitLabel(unit)})`
                        : `PACE (${paceUnitLabel(unit)})`}
                    </Text>
                    <Text style={s.recordStatBig} translate={false}>
                      {profile.speedBased
                        ? formatSpeed(tracker?.currentSpeedMps ?? null, unit)
                        : formatPace(currentPace)}
                    </Text>
                  </View>
                  <View style={s.recordPairDivider} />
                  <View style={s.recordStatHalf}>
                    <Text style={s.recordStatLabel} translate={false}>
                      {profile.speedBased
                        ? `AVG (${speedUnitLabel(unit)})`
                        : `AVG PACE (${paceUnitLabel(unit)})`}
                    </Text>
                    <Text style={s.recordStatBig} translate={false}>
                      {profile.speedBased
                        ? formatSpeed(
                            sec > 0 ? distanceMeters / sec : null,
                            unit,
                          )
                        : formatPace(avgPace)}
                    </Text>
                  </View>
                </View>
                <View style={s.recordDivider} />
                <View style={s.recordStatPair}>
                  <View style={s.recordStatHalf}>
                    <Text style={s.recordStatLabel}>CALORIES</Text>
                    <Text style={s.recordStatBig} translate={false}>
                      {String(liveCalories)}
                    </Text>
                  </View>
                  {tracker && tracker.elevationGainM > 1 ? (
                    <>
                      <View style={s.recordPairDivider} />
                      <View style={s.recordStatHalf}>
                        <Text style={s.recordStatLabel}>ELEV GAIN (FT)</Text>
                        <Text style={s.recordStatBig} translate={false}>
                          {String(Math.round(tracker.elevationGainM * 3.28084))}
                        </Text>
                      </View>
                    </>
                  ) : null}
                </View>
              </>
            ) : (
              <>
                <View style={s.recordDivider} />
                <View style={s.recordStatPair}>
                  <View style={s.recordStatHalf}>
                    <Text style={s.recordStatLabel}>CALORIES</Text>
                    <Text style={s.recordStatBig} translate={false}>
                      {String(liveCalories)}
                    </Text>
                  </View>
                  <View style={s.recordPairDivider} />
                  <View style={s.recordStatHalf}>
                    <Text style={s.recordStatLabel}>INTENSITY</Text>
                    <Text style={s.recordStatBig}>
                      {intensity === "easy"
                        ? "Easy"
                        : intensity === "hard"
                          ? "Hard"
                          : "Moderate"}
                    </Text>
                  </View>
                </View>
              </>
            )}
          </View>

          {!gpsLive ? renderIntensityChips() : null}

          {profile.strokeRate ? (
            <View style={s.strokeCard}>
              <Text style={s.strokeLabel}>Stroke rate (s/m)</Text>
              <View style={s.strokeRow}>
                <Pressable
                  style={s.strokeBtn}
                  onPress={() => setStrokeTarget((v) => Math.max(10, v - 1))}
                >
                  <Ionicons name="remove" size={22} color={c.textPrimary} />
                </Pressable>
                <Text style={s.strokeValue} translate={false}>
                  {strokeTarget}
                </Text>
                <Pressable
                  style={s.strokeBtn}
                  onPress={() => setStrokeTarget((v) => Math.min(60, v + 1))}
                >
                  <Ionicons name="add" size={22} color={c.textPrimary} />
                </Pressable>
              </View>
              <Text style={s.strokeHint}>
                Match this to your erg monitor — you can adjust it when you save.
              </Text>
            </View>
          ) : null}

          {gpsLive && (tracker?.points.length ?? 0) > 1 ? (
            <RouteTrace
              points={tracker!.points}
              stroke={c.primary}
              dotFill={c.textPrimary}
              style={s.routeCard}
            />
          ) : null}

          {gpsLive && tracker?.splits.length ? (
            <View style={s.splitsCard}>
              <Text style={s.splitsTitle}>Splits</Text>
              {tracker.splits.slice(-6).map((sp) => (
                <View key={sp.unit} style={s.splitRow}>
                  <Text style={s.splitUnit} translate={false}>
                    {unit === "mi" ? "Mile" : "Km"} {sp.unit}
                  </Text>
                  <Text style={s.splitTime} translate={false}>
                    {formatDuration(sp.durationSec)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {gpsLive && tracker?.gpsSignal === "searching" ? (
            <Text style={s.gpsSearching}>Locking onto GPS…</Text>
          ) : null}
          {gpsLive && tracker && !tracker.backgroundCapable ? (
            <Text style={s.gpsSearching}>
              Keep Fitfo open while tracking — background GPS isn't available on
              this device.
            </Text>
          ) : null}
        </ScrollView>

        {/* Strava control cluster: one pause circle while moving; paused splits
            into Resume + Finish so a stray tap can't end the workout. */}
        <View style={s.recordControlRow}>
          {running ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Pause workout"
              onPress={pauseResume}
              disabled={isSaving}
              style={({ pressed }) => [
                s.recordCircle,
                s.recordCirclePrimary,
                pressed ? s.recordCirclePressed : null,
              ]}
            >
              <Ionicons name="pause" size={34} color={inkOnPrimary} />
            </Pressable>
          ) : (
            <>
              <View style={s.recordControlCol}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Resume workout"
                  onPress={pauseResume}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    s.recordCircle,
                    s.recordCirclePrimary,
                    pressed ? s.recordCirclePressed : null,
                  ]}
                >
                  <Ionicons name="play" size={32} color={inkOnPrimary} />
                </Pressable>
                <Text style={s.recordCircleCaption}>Resume</Text>
              </View>
              <View style={s.recordControlCol}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Finish workout"
                  onPress={confirmFinish}
                  disabled={isSaving}
                  style={({ pressed }) => [
                    s.recordCircle,
                    s.recordCircleDark,
                    pressed ? s.recordCirclePressed : null,
                  ]}
                >
                  <Ionicons name="stop" size={30} color={c.textPrimary} />
                </Pressable>
                <Text style={s.recordCircleCaption}>Finish</Text>
              </View>
            </>
          )}
        </View>
      </>
    );
  }

  function renderSummary() {
    const snap = trackerRef.current;
    const usedGps = Boolean(snap && snap.distanceMeters > 15);
    return (
      <>
        <ScrollView
          contentContainerStyle={s.summaryContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Strava-style save: name it first, then the numbers. */}
          <TextInput
            value={sessionTitle}
            onChangeText={setSessionTitle}
            placeholder={defaultCardioTitle(sessionStartWallRef.current, profile.label)}
            placeholderTextColor={c.textMuted}
            style={s.titleInput}
            maxLength={80}
          />
          <Text style={s.summaryModality}>{profile.label}</Text>

          <View style={s.summaryStatStrip}>
            <View style={s.summaryStatCell}>
              <Text style={s.recordStatLabel}>TIME</Text>
              <Text style={s.summaryStatValue} translate={false}>
                {formatDuration(sec)}
              </Text>
            </View>
            {usedGps && snap ? (
              <>
                <View style={s.recordPairDivider} />
                <View style={s.summaryStatCell}>
                  <Text style={s.recordStatLabel} translate={false}>
                    DISTANCE ({unit})
                  </Text>
                  <Text style={s.summaryStatValue} translate={false}>
                    {formatDistance(snap.distanceMeters, unit)}
                  </Text>
                </View>
                <View style={s.recordPairDivider} />
                <View style={s.summaryStatCell}>
                  <Text style={s.recordStatLabel} translate={false}>
                    {profile.speedBased
                      ? `AVG (${speedUnitLabel(unit)})`
                      : `AVG PACE (${paceUnitLabel(unit)})`}
                  </Text>
                  <Text style={s.summaryStatValue} translate={false}>
                    {profile.speedBased
                      ? formatSpeed(sec > 0 ? snap.distanceMeters / sec : null, unit)
                      : formatPace(averagePaceSecPerUnit(snap.distanceMeters, sec, unit))}
                  </Text>
                </View>
              </>
            ) : null}
          </View>

          {usedGps && snap && snap.points.length > 1 ? (
            <RouteTrace
              points={snap.points}
              stroke={c.primary}
              dotFill={c.textPrimary}
              style={s.routeCard}
            />
          ) : null}

          {renderDetailFields(profile.manualDistance || usedGps)}

          <Text style={s.label}>Intensity</Text>
          {renderIntensityChips()}
        </ScrollView>

        <View style={s.footer}>
          <Pressable
            style={[s.primary, isSaving ? s.btnDisabled : null]}
            onPress={save}
            disabled={isSaving}
          >
            {isSaving ? (
              <ActivityIndicator color={inkOnPrimary} />
            ) : (
              <>
                <Ionicons name="checkmark" size={20} color={inkOnPrimary} />
                <Text style={s.primaryText}>
                  {saveLabel === "Save session" ? "Save activity" : saveLabel}
                </Text>
              </>
            )}
          </Pressable>
        </View>
      </>
    );
  }
}

/** Minimal Strava-style route sketch (no map tiles — just the path). */
function RouteTrace({
  points,
  stroke,
  dotFill,
  style,
}: {
  points: ReadonlyArray<{ lat: number; lng: number }>;
  stroke: string;
  dotFill: string;
  style?: object;
}) {
  const W = 100;
  const H = 60;
  const PAD = 6;

  const step = Math.max(1, Math.ceil(points.length / 240));
  const sampled: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i < points.length; i += step) sampled.push(points[i]);
  const last = points[points.length - 1];
  if (sampled[sampled.length - 1] !== last) sampled.push(last);

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of sampled) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const midLat = (minLat + maxLat) / 2;
  // Approximate meters-per-degree so the trace keeps real-world proportions.
  const lngScale = Math.cos((midLat * Math.PI) / 180);
  const spanLat = Math.max(maxLat - minLat, 1e-5);
  const spanLng = Math.max((maxLng - minLng) * lngScale, 1e-5);
  const scale = Math.min((W - PAD * 2) / spanLng, (H - PAD * 2) / spanLat);
  const offsetX = (W - spanLng * scale) / 2;
  const offsetY = (H - spanLat * scale) / 2;

  const coords = sampled
    .map((p) => {
      const x = offsetX + (p.lng - minLng) * lngScale * scale;
      const y = H - (offsetY + (p.lat - minLat) * scale);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const first = sampled[0];
  const fx = offsetX + (first.lng - minLng) * lngScale * scale;
  const fy = H - (offsetY + (first.lat - minLat) * scale);
  const lx = offsetX + (last.lng - minLng) * lngScale * scale;
  const ly = H - (offsetY + (last.lat - minLat) * scale);

  return (
    <View style={style}>
      <Svg width="100%" height={150} viewBox={`0 0 ${W} ${H}`}>
        <Polyline
          points={coords}
          fill="none"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <Circle cx={fx} cy={fy} r={2.2} fill={dotFill} />
        <Circle cx={lx} cy={ly} r={2.2} fill={stroke} />
      </Svg>
    </View>
  );
}

function parseLocaleFloat(raw: string): number | null {
  const cleaned = raw.replace(",", ".").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseIntSafe(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function createStyles(theme: ReturnType<typeof getTheme>, isDark: boolean) {
  const c = theme.colors;
  const inkOnPrimary = isDark ? "#1a1208" : "#fff";
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.background },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingBottom: 8,
    },
    headerLabel: { fontFamily: F.semiBold, fontSize: 15, color: c.textSecondary },
    gpsBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minWidth: 44,
      justifyContent: "flex-end",
    },
    gpsDot: { width: 8, height: 8, borderRadius: 4 },
    gpsText: { fontFamily: F.bold, fontSize: 12, color: c.textSecondary },

    setupContent: { paddingHorizontal: 20, paddingTop: 8, gap: 14, paddingBottom: 24 },
    prescribedCard: {
      flexDirection: "row",
      gap: 10,
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      alignItems: "flex-start",
    },
    prescribedTitle: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary },
    prescribedNotes: {
      marginTop: 3,
      fontFamily: F.regular,
      fontSize: 13,
      color: c.textSecondary,
    },
    modeToggle: {
      flexDirection: "row",
      gap: 8,
    },
    modeBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    modeBtnOn: { backgroundColor: c.primary, borderColor: c.primary },
    modeBtnHighlight: {
      backgroundColor: "rgba(255,111,34,0.16)",
      borderColor: "rgba(255,111,34,0.6)",
    },
    chipTextHighlight: { color: c.primary, fontFamily: F.bold },
    modalityInput: {
      borderBottomColor: c.primary,
      borderBottomWidth: 1,
      color: c.textPrimary,
      fontFamily: F.bold,
      fontSize: 22,
      padding: 8,
    },
    label: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    chipGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    chipOn: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontFamily: F.semiBold, fontSize: 13, color: c.textSecondary },
    chipTextOn: { color: inkOnPrimary, fontFamily: F.bold },
    minutesRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    minuteChip: {
      minWidth: 56,
      alignItems: "center",
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    healthStrip: {
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 12,
      gap: 8,
    },
    healthStripHeader: { flexDirection: "row", alignItems: "center", gap: 6 },
    recentStrip: {
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      padding: 12,
      gap: 10,
    },
    recentChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    recentChip: {
      maxWidth: "100%",
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: isDark ? "rgba(255,255,255,0.05)" : "#FFFFFF",
      borderWidth: 1,
      borderColor: c.borderSoft,
    },

    /* ── Strava-style record stage ─────────────────────────────────── */
    recordStage: {
      borderRadius: 20,
      backgroundColor: isDark ? "rgba(255,255,255,0.03)" : "#FFFFFF",
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 18,
      paddingHorizontal: 16,
    },
    recordStatBlock: {
      alignItems: "center",
      paddingVertical: 10,
      gap: 2,
    },
    recordStatLabel: {
      fontFamily: F.bold,
      fontSize: 11,
      letterSpacing: 1.4,
      color: c.textMuted,
    },
    recordStatHero: {
      fontFamily: F.black,
      fontSize: 64,
      letterSpacing: -1.5,
      fontVariant: ["tabular-nums"],
      color: c.textPrimary,
    },
    recordStatBig: {
      fontFamily: F.black,
      fontSize: 30,
      letterSpacing: -0.5,
      fontVariant: ["tabular-nums"],
      color: c.textPrimary,
    },
    recordDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.borderSoft,
      marginVertical: 6,
    },
    recordStatPair: {
      flexDirection: "row",
      alignItems: "stretch",
    },
    recordStatHalf: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      gap: 2,
    },
    recordPairDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: c.borderSoft,
    },
    recordOptionsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
    },
    recordOptionPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: c.borderSoft,
      backgroundColor: isDark ? "rgba(255,255,255,0.04)" : "#FFFFFF",
    },
    recordOptionPillOn: {
      borderColor: c.primary,
      backgroundColor: isDark ? "rgba(255,111,34,0.12)" : c.primarySoftText,
    },
    recordOptionText: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textMuted,
    },
    recordOptionTextOn: {
      color: c.primary,
    },
    recordControlRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "center",
      gap: 36,
      paddingTop: 6,
    },
    recordControlCol: {
      alignItems: "center",
      gap: 6,
    },
    recordCircle: {
      width: 84,
      height: 84,
      borderRadius: 42,
      alignItems: "center",
      justifyContent: "center",
    },
    recordCirclePrimary: {
      backgroundColor: c.primary,
      shadowColor: c.primary,
      shadowOpacity: 0.45,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    recordCircleDark: {
      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "#FFFFFF",
      borderWidth: 2,
      borderColor: isDark ? "rgba(255,255,255,0.28)" : c.border,
    },
    recordCirclePressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    recordCircleLabel: {
      fontFamily: F.black,
      fontSize: 17,
      letterSpacing: 1.6,
      color: isDark ? "#1a1208" : "#fff",
    },
    recordCircleCaption: {
      fontFamily: F.bold,
      fontSize: 12,
      color: c.textSecondary,
    },
    liveTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      marginBottom: 10,
    },
    pausedBadge: {
      fontFamily: F.black,
      fontSize: 11,
      letterSpacing: 1.6,
      color: c.primary,
    },
    titleInput: {
      fontFamily: F.black,
      fontSize: 24,
      letterSpacing: -0.4,
      color: c.textPrimary,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.borderSoft,
      marginBottom: 6,
    },
    summaryStatStrip: {
      flexDirection: "row",
      alignItems: "stretch",
      borderRadius: 16,
      backgroundColor: isDark ? "rgba(255,255,255,0.03)" : "#FFFFFF",
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 12,
      marginTop: 10,
    },
    summaryStatCell: {
      flex: 1,
      alignItems: "center",
      gap: 2,
    },
    summaryStatValue: {
      fontFamily: F.black,
      fontSize: 22,
      letterSpacing: -0.4,
      fontVariant: ["tabular-nums"],
      color: c.textPrimary,
    },
    healthStripTitle: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    healthRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: "transparent",
    },
    healthRowOn: { borderColor: c.primary },
    healthRowTitle: { fontFamily: F.semiBold, fontSize: 14, color: c.textPrimary },
    healthRowSub: {
      marginTop: 1,
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textSecondary,
    },
    detailsToggle: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
    },
    detailsToggleText: { fontFamily: F.semiBold, fontSize: 14, color: c.textSecondary },
    gpsToggleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    gpsToggleTitle: { fontFamily: F.bold, fontSize: 15, color: c.textPrimary },
    gpsToggleSub: {
      marginTop: 2,
      fontFamily: F.regular,
      fontSize: 12.5,
      color: c.textSecondary,
    },
    unitRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    unitToggle: {
      flexDirection: "row",
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      overflow: "hidden",
      alignSelf: "flex-end",
    },
    unitBtn: { paddingHorizontal: 16, paddingVertical: 8 },
    unitBtnOn: { backgroundColor: c.primary },
    unitText: { fontFamily: F.bold, fontSize: 13, color: c.textSecondary },
    unitTextOn: { color: inkOnPrimary },
    goalBlock: { gap: 10 },
    adjustRow: { flexDirection: "row", gap: 10 },
    adjustBtn: {
      minWidth: 60,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
    },
    adjustText: { fontFamily: F.semiBold, fontSize: 15, color: c.textPrimary },
    goalValue: { fontFamily: F.bold, fontSize: 18, color: c.primary },

    liveContent: {
      paddingHorizontal: 20,
      paddingTop: 4,
      paddingBottom: 24,
      alignItems: "center",
      gap: 14,
    },
    liveModality: {
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textSecondary,
    },
    clock: {
      fontFamily: F.bold,
      fontSize: 64,
      lineHeight: 70,
      letterSpacing: -1.5,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    goal: { fontFamily: F.medium, fontSize: 15, color: c.primary },
    statGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      justifyContent: "center",
      alignSelf: "stretch",
    },
    statTile: {
      flexBasis: "47%",
      flexGrow: 1,
      alignItems: "center",
      paddingVertical: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    statValue: {
      fontFamily: F.bold,
      fontSize: 26,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    statLabel: {
      marginTop: 2,
      fontFamily: F.medium,
      fontSize: 12,
      color: c.textMuted,
    },
    intensityRow: { flexDirection: "row", gap: 8, alignSelf: "stretch" },
    intensityChip: {
      flex: 1,
      alignItems: "center",
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    strokeCard: {
      alignSelf: "stretch",
      alignItems: "center",
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      gap: 8,
    },
    strokeLabel: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    strokeRow: { flexDirection: "row", alignItems: "center", gap: 22 },
    strokeBtn: {
      width: 44,
      height: 44,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    strokeValue: {
      fontFamily: F.bold,
      fontSize: 36,
      color: c.textPrimary,
      minWidth: 64,
      textAlign: "center",
      fontVariant: ["tabular-nums"],
    },
    strokeHint: {
      fontFamily: F.regular,
      fontSize: 12,
      color: c.textMuted,
      textAlign: "center",
    },
    routeCard: {
      alignSelf: "stretch",
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 8,
    },
    splitsCard: {
      alignSelf: "stretch",
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
      gap: 8,
    },
    splitsTitle: {
      fontFamily: F.bold,
      fontSize: 12,
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: c.textMuted,
    },
    splitRow: { flexDirection: "row", justifyContent: "space-between" },
    splitUnit: { fontFamily: F.semiBold, fontSize: 14, color: c.textSecondary },
    splitTime: {
      fontFamily: F.bold,
      fontSize: 14,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    gpsSearching: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      textAlign: "center",
      paddingHorizontal: 12,
    },

    summaryContent: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 24, gap: 12 },
    summaryHero: { alignItems: "center", gap: 4, paddingVertical: 8 },
    summaryModality: {
      fontFamily: F.bold,
      fontSize: 14,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: c.textSecondary,
    },
    summaryTime: {
      fontFamily: F.bold,
      fontSize: 44,
      color: c.textPrimary,
      fontVariant: ["tabular-nums"],
    },
    summarySub: { fontFamily: F.medium, fontSize: 15, color: c.textSecondary },
    fieldRow: { flexDirection: "row", alignItems: "flex-end", gap: 12 },
    fieldGrid: { flexDirection: "row", gap: 12 },
    fieldHalf: { flex: 1, gap: 6 },
    fieldInput: {
      marginTop: 6,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surfaceMuted,
      color: c.textPrimary,
      fontFamily: F.semiBold,
      fontSize: 16,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    notesInput: { minHeight: 76, textAlignVertical: "top" },

    footer: { paddingHorizontal: 16 },
    footerStack: { paddingHorizontal: 16, gap: 10, paddingTop: 4 },
    footerHint: {
      fontFamily: F.regular,
      fontSize: 13,
      lineHeight: 18,
      color: c.textSecondary,
      textAlign: "center",
    },
    footerRow: { flexDirection: "row", gap: 12, paddingHorizontal: 16 },
    secondary: {
      flex: 1,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 16,
      flexDirection: "row",
      gap: 8,
    },
    secondaryOn: { borderColor: c.primary },
    secondaryText: { fontFamily: F.bold, fontSize: 16, color: c.textPrimary },
    primary: {
      flex: 1.2,
      borderRadius: 16,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 16,
      flexDirection: "row",
      gap: 8,
    },
    primaryText: { fontFamily: F.bold, fontSize: 16, color: inkOnPrimary },
    primaryFull: {
      alignSelf: "stretch",
      borderRadius: 16,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 16,
      paddingHorizontal: 20,
      flexDirection: "row",
      gap: 8,
    },
    btnDisabled: { opacity: 0.6 },
  });
}
