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
    const [steps, activeCaloriesKcal, distanceMeters, heartRateStats] =
      await Promise.all([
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
      ]);
    const averageHeartRate = heartRateStats.averageQuantity?.quantity;
    return {
      steps: Math.round(steps),
      activeCaloriesKcal: Math.round(activeCaloriesKcal),
      distanceMeters: Math.round(distanceMeters),
      averageHeartRateBpm:
        averageHeartRate != null ? Math.round(averageHeartRate) : null,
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
