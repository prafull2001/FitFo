/**
 * Apple Health (HealthKit) integration.
 *
 * All HealthKit access flows through this module so platform guards live in
 * one place. The native module is require()d lazily inside an iOS check:
 * Android (and an iOS build that predates the HealthKit pods) never evaluates
 * it, so every export is safe to call anywhere — non-iOS callers just get
 * "unavailable" / no-op results.
 *
 * "Connected" is a local flag we set after the athlete completes the
 * permission prompt. HealthKit deliberately hides whether READ access was
 * granted, so this flag plus the workout WRITE authorization status is the
 * best connection signal available to any app.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";

import {
  clampWorkoutEndMs,
  daysAgo,
  describeWorkoutActivityType,
  estimateStrengthWorkoutCaloriesKcal,
  kgToLbs,
  sleepHoursFromAnalysisSamples,
  startOfLocalDay,
  type AppleHealthDailySummary,
  type AppleHealthWorkoutSummary,
  type CompletedWorkoutHealthInput,
} from "./appleHealthWorkout";

export type {
  AppleHealthDailySummary,
  AppleHealthWorkoutSummary,
  CompletedWorkoutHealthInput,
} from "./appleHealthWorkout";

export type AppleHealthStatus = "unavailable" | "not_connected" | "connected";

export type AppleHealthConnectResult =
  | { connected: true }
  | {
      connected: false;
      reason: "unsupported" | "unavailable" | "request_failed";
    };

export type AppleHealthWorkoutSyncResult = "saved" | "saved_on_watch" | "skipped" | "failed";

const CONNECTED_STORAGE_KEY = "@fitfo/apple-health-connected";

/** Everything Fitfo asks to read. Read grants are invisible afterwards by HealthKit design. */
const READ_TYPES = [
  "HKQuantityTypeIdentifierStepCount",
  "HKQuantityTypeIdentifierActiveEnergyBurned",
  "HKQuantityTypeIdentifierDistanceWalkingRunning",
  "HKQuantityTypeIdentifierHeartRate",
  "HKQuantityTypeIdentifierBodyMass",
  "HKCategoryTypeIdentifierSleepAnalysis",
  "HKWorkoutTypeIdentifier",
] as const;

/** Workouts plus their active-energy samples are all Fitfo ever writes. */
const WRITE_TYPES = [
  "HKWorkoutTypeIdentifier",
  "HKQuantityTypeIdentifierActiveEnergyBurned",
] as const;

type HealthKitModule = typeof import("@kingstinct/react-native-healthkit");

let cachedModule: HealthKitModule | null | undefined;

function isExpoGo(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

/**
 * Lazily load the HealthKit module. Returns null off-iOS and when the native
 * Nitro module is missing (e.g. running a dev client built before this
 * feature), so a stale binary degrades to "unavailable" instead of crashing.
 * Also skips Expo Go — NitroModules are not supported there and throw fatally.
 */
function getHealthKit(): HealthKitModule | null {
  if (Platform.OS !== "ios" || isExpoGo()) {
    return null;
  }
  if (cachedModule !== undefined) {
    return cachedModule;
  }
  try {
    cachedModule = require("@kingstinct/react-native-healthkit") as HealthKitModule;
  } catch (error) {
    console.warn("[appleHealth] HealthKit module failed to load:", error);
    cachedModule = null;
  }
  return cachedModule;
}

/** True when this device can talk to HealthKit at all (iPhone, module present). */
export function isAppleHealthSupported(): boolean {
  const healthKit = getHealthKit();
  if (!healthKit) {
    return false;
  }
  try {
    return healthKit.isHealthDataAvailable();
  } catch (error) {
    console.warn("[appleHealth] isHealthDataAvailable threw:", error);
    return false;
  }
}

async function getStoredConnectedFlag(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(CONNECTED_STORAGE_KEY)) === "1";
  } catch {
    return false;
  }
}

export async function getAppleHealthStatus(): Promise<AppleHealthStatus> {
  if (!isAppleHealthSupported()) {
    return "unavailable";
  }

  const healthKit = getHealthKit();
  let writeStatus: number | null = null;
  if (healthKit) {
    try {
      writeStatus = healthKit.authorizationStatusFor("HKWorkoutTypeIdentifier");
      if (writeStatus === healthKit.AuthorizationStatus.sharingDenied) {
        // Athlete revoked workout writes in Health — clear stale opt-in.
        await disconnectAppleHealth();
        return "not_connected";
      }
    } catch (error) {
      console.warn("[appleHealth] authorizationStatusFor threw:", error);
    }
  }

  const stored = await getStoredConnectedFlag();
  if (stored) {
    return "connected";
  }

  // Heal the local flag when permissions were granted outside Fitfo's Connect flow.
  if (
    healthKit &&
    writeStatus === healthKit.AuthorizationStatus.sharingAuthorized
  ) {
    try {
      await AsyncStorage.setItem(CONNECTED_STORAGE_KEY, "1");
    } catch (error) {
      console.warn("[appleHealth] failed to persist connection flag:", error);
    }
    return "connected";
  }

  return "not_connected";
}

/**
 * Show the HealthKit permission sheet. Only call this from a user action
 * (e.g. the Connect button) — never on app launch.
 */
export async function connectAppleHealth(): Promise<AppleHealthConnectResult> {
  const healthKit = getHealthKit();
  if (!healthKit) {
    return { connected: false, reason: "unsupported" };
  }
  if (!isAppleHealthSupported()) {
    return { connected: false, reason: "unavailable" };
  }
  try {
    await healthKit.requestAuthorization({
      toShare: [...WRITE_TYPES],
      toRead: [...READ_TYPES],
    });
    // The prompt completed; per HealthKit design we cannot see read grants,
    // so treat the account as connected and let queries return what they may.
    await AsyncStorage.setItem(CONNECTED_STORAGE_KEY, "1");
    return { connected: true };
  } catch (error) {
    console.warn("[appleHealth] requestAuthorization failed:", error);
    return { connected: false, reason: "request_failed" };
  }
}

/**
 * Stop syncing from Fitfo's side. HealthKit permissions themselves are only
 * revocable from the Health app; we just clear the local opt-in.
 */
export async function disconnectAppleHealth(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CONNECTED_STORAGE_KEY);
  } catch (error) {
    console.warn("[appleHealth] failed to clear connection flag:", error);
  }
}

/** True when the athlete granted permission to save workouts into Health. */
export function canWriteWorkoutsToAppleHealth(): boolean {
  const healthKit = getHealthKit();
  if (!healthKit) {
    return false;
  }
  try {
    return (
      healthKit.authorizationStatusFor("HKWorkoutTypeIdentifier") ===
      healthKit.AuthorizationStatus.sharingAuthorized
    );
  } catch (error) {
    console.warn("[appleHealth] authorizationStatusFor threw:", error);
    return false;
  }
}

type SummableQuantityIdentifier =
  | "HKQuantityTypeIdentifierStepCount"
  | "HKQuantityTypeIdentifierActiveEnergyBurned"
  | "HKQuantityTypeIdentifierDistanceWalkingRunning";

async function sumQuantityToday<T extends SummableQuantityIdentifier>(
  healthKit: HealthKitModule,
  identifier: T,
  unit: import("@kingstinct/react-native-healthkit").UnitForIdentifier<T>,
  now: Date,
): Promise<number> {
  const stats = await healthKit.queryStatisticsForQuantity(
    identifier,
    ["cumulativeSum"],
    { filter: { date: { startDate: startOfLocalDay(now), endDate: now } }, unit },
  );
  return stats.sumQuantity?.quantity ?? 0;
}

/**
 * Re-request authorization so athletes who connected before weight/sleep were
 * added get a prompt for the new types. No-op when HealthKit is unavailable or
 * the athlete never opted in.
 */
export async function ensureAppleHealthCheckInPermissions(): Promise<void> {
  const healthKit = getHealthKit();
  if (!healthKit || !isAppleHealthSupported()) {
    return;
  }
  if (!(await getStoredConnectedFlag())) {
    return;
  }
  try {
    await healthKit.requestAuthorization({
      toShare: [...WRITE_TYPES],
      toRead: [...READ_TYPES],
    });
  } catch (error) {
    console.warn("[appleHealth] ensureCheckInPermissions failed:", error);
  }
}

async function fetchLatestWeightLbs(
  healthKit: HealthKitModule,
): Promise<number | null> {
  try {
    const sample = await healthKit.getMostRecentQuantitySample(
      "HKQuantityTypeIdentifierBodyMass",
      "kg",
    );
    const kg = sample?.quantity;
    if (kg == null || !(kg > 0) || !(kg < 500)) {
      return null;
    }
    return Math.round(kgToLbs(kg) * 10) / 10;
  } catch (error) {
    console.warn("[appleHealth] fetchLatestWeightLbs failed:", error);
    return null;
  }
}

async function fetchLastNightSleepHours(
  healthKit: HealthKitModule,
  now: Date,
): Promise<number | null> {
  try {
    // Window covers a typical overnight sleep ending this morning.
    const windowStart = new Date(now);
    windowStart.setDate(windowStart.getDate() - 1);
    windowStart.setHours(12, 0, 0, 0);
    const samples = await healthKit.queryCategorySamples(
      "HKCategoryTypeIdentifierSleepAnalysis",
      {
        filter: { date: { startDate: windowStart, endDate: now } },
        limit: 200,
        ascending: false,
      },
    );
    return sleepHoursFromAnalysisSamples(
      samples.map((sample) => ({
        value: Number(sample.value),
        startDate: sample.startDate,
        endDate: sample.endDate,
      })),
    );
  } catch (error) {
    console.warn("[appleHealth] fetchLastNightSleepHours failed:", error);
    return null;
  }
}

/**
 * Today's steps / active calories / distance (and average heart rate), from
 * local midnight to now. Types the athlete declined simply read as zero —
 * HealthKit does not distinguish "denied" from "no data yet".
 */
export async function fetchTodayHealthSummary(): Promise<AppleHealthDailySummary | null> {
  const healthKit = getHealthKit();
  if (!healthKit || !isAppleHealthSupported()) {
    return null;
  }
  try {
    const now = new Date();
    const [
      steps,
      activeCaloriesKcal,
      distanceMeters,
      heartRateStats,
      weightLbs,
      sleepHours,
    ] = await Promise.all([
      sumQuantityToday(healthKit, "HKQuantityTypeIdentifierStepCount", "count", now),
      sumQuantityToday(
        healthKit,
        "HKQuantityTypeIdentifierActiveEnergyBurned",
        "kcal",
        now,
      ),
      sumQuantityToday(
        healthKit,
        "HKQuantityTypeIdentifierDistanceWalkingRunning",
        "m",
        now,
      ),
      healthKit.queryStatisticsForQuantity(
        "HKQuantityTypeIdentifierHeartRate",
        ["discreteAverage"],
        {
          filter: { date: { startDate: startOfLocalDay(now), endDate: now } },
          unit: "count/min",
        },
      ),
      fetchLatestWeightLbs(healthKit),
      fetchLastNightSleepHours(healthKit, now),
    ]);
    const averageHeartRate = heartRateStats.averageQuantity?.quantity;
    return {
      steps: Math.round(steps),
      activeCaloriesKcal: Math.round(activeCaloriesKcal),
      distanceMeters: Math.round(distanceMeters),
      averageHeartRateBpm:
        averageHeartRate != null ? Math.round(averageHeartRate) : null,
      weightLbs,
      sleepHours,
    };
  } catch (error) {
    console.warn("[appleHealth] fetchTodayHealthSummary failed:", error);
    return null;
  }
}

/**
 * Workouts recorded in Apple Health (by any app) over the trailing `days`,
 * newest first.
 */
export async function fetchRecentAppleHealthWorkouts(
  days = 7,
  limit = 50,
): Promise<AppleHealthWorkoutSummary[]> {
  const healthKit = getHealthKit();
  if (!healthKit || !isAppleHealthSupported()) {
    return [];
  }
  try {
    const now = new Date();
    const workouts = await healthKit.queryWorkoutSamples({
      filter: { date: { startDate: daysAgo(days, now), endDate: now } },
      limit,
      ascending: false,
    });
    return workouts.map((workout) => {
      const durationSeconds = workout.duration?.quantity ?? 0;
      let sourceName: string | null = null;
      try {
        sourceName = workout.sourceRevision?.source?.name ?? null;
      } catch {
        // Source proxies can be unavailable for some samples; not worth failing over.
      }
      return {
        id: workout.uuid,
        activityName: describeWorkoutActivityType(workout.workoutActivityType),
        startIso: new Date(workout.startDate).toISOString(),
        endIso: new Date(workout.endDate).toISOString(),
        durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
        activeCaloriesKcal:
          workout.totalEnergyBurned?.quantity != null
            ? Math.round(workout.totalEnergyBurned.quantity)
            : null,
        distanceMeters:
          workout.totalDistance?.quantity != null
            ? Math.round(workout.totalDistance.quantity)
            : null,
        sourceName,
      };
    });
  } catch (error) {
    console.warn("[appleHealth] fetchRecentAppleHealthWorkouts failed:", error);
    return [];
  }
}

/**
 * Write a finished Fitfo strength session into Apple Health. Throws on save
 * failure; callers that must never block completion should use
 * syncCompletedWorkoutToAppleHealth instead.
 */
export async function saveWorkoutToAppleHealth(
  input: CompletedWorkoutHealthInput,
): Promise<void> {
  const healthKit = getHealthKit();
  if (!healthKit || !isAppleHealthSupported()) {
    throw new Error("Apple Health is not available on this device.");
  }
  if (!canWriteWorkoutsToAppleHealth()) {
    throw new Error("Fitfo does not have permission to save workouts.");
  }

  const startDate = new Date(input.startedAtMs);
  const endDate = new Date(clampWorkoutEndMs(input.startedAtMs, input.endedAtMs));
  const caloriesKcal =
    input.activeCaloriesKcal ??
    estimateStrengthWorkoutCaloriesKcal(
      input.activeDurationSeconds,
      input.bodyWeightLbs,
    );

  // Attach the energy as a sample (not just a workout total) when permitted so
  // it counts toward the Move ring; the native side derives the total from it.
  const canWriteEnergy =
    healthKit.authorizationStatusFor("HKQuantityTypeIdentifierActiveEnergyBurned") ===
    healthKit.AuthorizationStatus.sharingAuthorized;
  const quantities =
    caloriesKcal != null && canWriteEnergy
      ? [
          {
            quantityType: "HKQuantityTypeIdentifierActiveEnergyBurned" as const,
            unit: "kcal",
            quantity: caloriesKcal,
            startDate,
            endDate,
          },
        ]
      : [];

  await healthKit.saveWorkoutSample(
    healthKit.WorkoutActivityType.traditionalStrengthTraining,
    quantities,
    startDate,
    endDate,
    caloriesKcal != null ? { energyBurned: caloriesKcal } : undefined,
    {
      HKMetadataKeyWorkoutBrandName: "Fitfo",
      HKMetadataKeyIndoorWorkout: true,
      ...(input.title?.trim() ? { FitfoWorkoutTitle: input.title.trim() } : {}),
    },
  );
}

/**
 * Fire-and-forget sync used when a workout finishes. Never throws and never
 * prompts: skips quietly unless the athlete already connected Apple Health.
 */
export async function syncCompletedWorkoutToAppleHealth(
  input: CompletedWorkoutHealthInput,
): Promise<AppleHealthWorkoutSyncResult> {
  try {
    if ((await getAppleHealthStatus()) !== "connected") {
      return "skipped";
    }
    if (!canWriteWorkoutsToAppleHealth()) {
      // Connected but the athlete revoked (or never granted) workout writes.
      return "skipped";
    }
    await saveWorkoutToAppleHealth(input);
    return "saved";
  } catch (error) {
    console.warn("[appleHealth] workout sync failed:", error);
    return "failed";
  }
}

/**
 * Average heart rate (bpm) across a time window. Reads whatever HR sources
 * write into Apple Health — Apple Watch, WHOOP, chest straps — so cardio
 * session summaries can prefill a real avg HR. Null when unavailable.
 */
export async function fetchAverageHeartRateBetween(
  startMs: number,
  endMs: number,
): Promise<number | null> {
  const healthKit = getHealthKit();
  if (!healthKit || !isAppleHealthSupported() || endMs <= startMs) {
    return null;
  }
  try {
    const stats = await healthKit.queryStatisticsForQuantity(
      "HKQuantityTypeIdentifierHeartRate",
      ["discreteAverage"],
      {
        filter: {
          date: { startDate: new Date(startMs), endDate: new Date(endMs) },
        },
        unit: "count/min",
      },
    );
    const avg = stats.averageQuantity?.quantity;
    return avg != null && avg >= 40 && avg <= 240 ? Math.round(avg) : null;
  } catch (error) {
    console.warn("[appleHealth] fetchAverageHeartRateBetween failed:", error);
    return null;
  }
}

export interface CardioWorkoutHealthInput {
  /** Canonical cardio modality key (run, walk, bike, row, …). */
  modality: string;
  startedAtMs: number;
  endedAtMs: number;
  activeCaloriesKcal?: number | null;
  distanceMeters?: number | null;
  indoor: boolean;
}

function cardioWorkoutActivityType(
  healthKit: NonNullable<HealthKitModule>,
  modality: string,
) {
  const t = healthKit.WorkoutActivityType;
  switch (modality) {
    case "run":
      return t.running;
    case "walk":
      return t.walking;
    case "bike":
      return t.cycling;
    case "row":
      return t.rowing;
    case "swim":
      return t.swimming;
    case "hike":
      return t.hiking;
    case "elliptical":
      return t.elliptical;
    case "stair_climber":
      return t.stairClimbing;
    case "jump_rope":
      return t.jumpRope;
    case "hiit":
      return t.highIntensityIntervalTraining;
    default:
      return t.crossTraining;
  }
}

/**
 * Fire-and-forget sync of an in-app tracked cardio session into Apple Health
 * (counts toward Move ring / shows in Fitness alongside Watch workouts).
 * Only call for sessions tracked live in Fitfo — quick manual logs are often
 * already recorded by the athlete's watch, and writing them again would
 * double-count.
 */
export async function syncCardioWorkoutToAppleHealth(
  input: CardioWorkoutHealthInput,
): Promise<AppleHealthWorkoutSyncResult> {
  try {
    if ((await getAppleHealthStatus()) !== "connected") {
      return "skipped";
    }
    if (!canWriteWorkoutsToAppleHealth()) {
      return "skipped";
    }
    const healthKit = getHealthKit();
    if (!healthKit) {
      return "skipped";
    }

    const startDate = new Date(input.startedAtMs);
    const endDate = new Date(clampWorkoutEndMs(input.startedAtMs, input.endedAtMs));
    const caloriesKcal =
      input.activeCaloriesKcal != null && input.activeCaloriesKcal > 0
        ? Math.round(input.activeCaloriesKcal)
        : null;

    const canWriteEnergy =
      healthKit.authorizationStatusFor("HKQuantityTypeIdentifierActiveEnergyBurned") ===
      healthKit.AuthorizationStatus.sharingAuthorized;
    const quantities =
      caloriesKcal != null && canWriteEnergy
        ? [
            {
              quantityType: "HKQuantityTypeIdentifierActiveEnergyBurned" as const,
              unit: "kcal",
              quantity: caloriesKcal,
              startDate,
              endDate,
            },
          ]
        : [];

    const totals: { energyBurned?: number; distance?: number } = {};
    if (caloriesKcal != null) totals.energyBurned = caloriesKcal;
    if (input.distanceMeters != null && input.distanceMeters > 0) {
      totals.distance = Math.round(input.distanceMeters);
    }

    await healthKit.saveWorkoutSample(
      cardioWorkoutActivityType(healthKit, input.modality),
      quantities,
      startDate,
      endDate,
      Object.keys(totals).length ? totals : undefined,
      {
        HKMetadataKeyWorkoutBrandName: "Fitfo",
        HKMetadataKeyIndoorWorkout: input.indoor,
      },
    );
    return "saved";
  } catch (error) {
    console.warn("[appleHealth] cardio workout sync failed:", error);
    return "failed";
  }
}
