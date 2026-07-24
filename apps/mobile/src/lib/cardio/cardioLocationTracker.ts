/**
 * GPS engine for outdoor cardio sessions (run / walk / bike / hike).
 *
 * Primary path is a TaskManager location task started with
 * `Location.startLocationUpdatesAsync`: on iOS that is the only expo-location
 * mode that sets `allowsBackgroundLocationUpdates`, and on Android it runs a
 * foreground service — both keep tracking alive with the screen locked. When
 * the task can't start (rare — e.g. restricted devices), we fall back to a
 * foreground `watchPositionAsync` watcher; the session screen keeps the screen
 * awake so tracking still works, it just won't survive backgrounding.
 *
 * One session at a time (module singleton), matching the one-active-workout
 * model of the rest of the app.
 */

import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

import { haversineMeters, metersPerUnit, type CardioSplit, type DistanceUnit } from "./cardioMetrics";

export const CARDIO_LOCATION_TASK = "fitfo-cardio-location-task";

export interface TrackPoint {
  lat: number;
  lng: number;
  /** Epoch ms from the fix (device GPS clock). */
  t: number;
  altM: number | null;
  accM: number | null;
}

export type GpsSignal = "searching" | "good" | "weak";

export interface TrackerSnapshot {
  tracking: boolean;
  paused: boolean;
  /** True when the OS-level task/foreground-service path is active. */
  backgroundCapable: boolean;
  distanceMeters: number;
  elevationGainM: number;
  /** Exponentially-smoothed current speed; null until moving. */
  currentSpeedMps: number | null;
  gpsSignal: GpsSignal;
  lastAccuracyM: number | null;
  points: TrackPoint[];
  splits: CardioSplit[];
  splitUnit: DistanceUnit;
}

type Listener = (snapshot: TrackerSnapshot) => void;

// Reject fixes worse than this — they smear distance while standing still.
const MAX_ACCURACY_M = 40;
// Below this per-fix displacement we treat movement as GPS jitter.
const MIN_STEP_M = 2;
// Per-modality ceiling guards against GPS teleports; set at start().
const DEFAULT_MAX_SPEED_MPS = 12.5;
const SPEED_SMOOTHING = 0.35;

interface TrackerState {
  tracking: boolean;
  paused: boolean;
  backgroundCapable: boolean;
  maxSpeedMps: number;
  splitUnit: DistanceUnit;
  distanceMeters: number;
  elevationGainM: number;
  activeGpsSec: number;
  currentSpeedMps: number | null;
  lastAccuracyM: number | null;
  gotFirstFix: boolean;
  lastPoint: TrackPoint | null;
  lastAltM: number | null;
  points: TrackPoint[];
  splits: CardioSplit[];
  lastSplitDistanceM: number;
  lastSplitActiveSec: number;
}

function freshState(): TrackerState {
  return {
    tracking: false,
    paused: false,
    backgroundCapable: false,
    maxSpeedMps: DEFAULT_MAX_SPEED_MPS,
    splitUnit: "mi",
    distanceMeters: 0,
    elevationGainM: 0,
    activeGpsSec: 0,
    currentSpeedMps: null,
    lastAccuracyM: null,
    gotFirstFix: false,
    lastPoint: null,
    lastAltM: null,
    points: [],
    splits: [],
    lastSplitDistanceM: 0,
    lastSplitActiveSec: 0,
  };
}

let state: TrackerState = freshState();
let watcher: Location.LocationSubscription | null = null;
const listeners = new Set<Listener>();

function snapshot(): TrackerSnapshot {
  const acc = state.lastAccuracyM;
  const gpsSignal: GpsSignal = !state.gotFirstFix
    ? "searching"
    : acc != null && acc > 25
      ? "weak"
      : "good";
  return {
    tracking: state.tracking,
    paused: state.paused,
    backgroundCapable: state.backgroundCapable,
    distanceMeters: state.distanceMeters,
    elevationGainM: state.elevationGainM,
    currentSpeedMps: state.currentSpeedMps,
    gpsSignal,
    lastAccuracyM: acc,
    points: state.points,
    splits: state.splits,
    splitUnit: state.splitUnit,
  };
}

function emit() {
  const snap = snapshot();
  listeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // A broken listener must not kill location ingestion.
    }
  });
}

function ingest(location: Location.LocationObject) {
  if (!state.tracking) return;
  const acc = location.coords.accuracy ?? null;
  state.lastAccuracyM = acc;

  if (acc != null && acc > MAX_ACCURACY_M) {
    // Too fuzzy to trust for distance, but it still proves the radio is alive.
    emit();
    return;
  }
  state.gotFirstFix = true;

  if (state.paused) {
    emit();
    return;
  }

  const point: TrackPoint = {
    lat: location.coords.latitude,
    lng: location.coords.longitude,
    t: location.timestamp || Date.now(),
    altM: location.coords.altitude ?? null,
    accM: acc,
  };

  const last = state.lastPoint;
  if (!last) {
    // First point after start/resume anchors the path without adding distance.
    state.lastPoint = point;
    state.lastAltM = point.altM;
    state.points.push(point);
    emit();
    return;
  }

  const dtSec = (point.t - last.t) / 1000;
  if (dtSec <= 0) return;

  const stepM = haversineMeters(last.lat, last.lng, point.lat, point.lng);
  const speed = stepM / dtSec;
  if (speed > state.maxSpeedMps) {
    // GPS teleport — drop the fix entirely and re-anchor on the next one.
    state.lastPoint = point;
    return;
  }

  if (stepM < MIN_STEP_M) {
    // Standing still (or crawling jitter): time passes, distance doesn't.
    state.activeGpsSec += dtSec;
    state.currentSpeedMps =
      state.currentSpeedMps == null
        ? 0
        : state.currentSpeedMps * (1 - SPEED_SMOOTHING);
    state.lastPoint = { ...point, lat: last.lat, lng: last.lng };
    emit();
    return;
  }

  state.distanceMeters += stepM;
  state.activeGpsSec += dtSec;
  state.currentSpeedMps =
    state.currentSpeedMps == null
      ? speed
      : state.currentSpeedMps * (1 - SPEED_SMOOTHING) + speed * SPEED_SMOOTHING;

  if (point.altM != null && state.lastAltM != null) {
    const climb = point.altM - state.lastAltM;
    if (climb > 1.2) state.elevationGainM += climb;
  }
  if (point.altM != null) state.lastAltM = point.altM;

  state.lastPoint = point;
  state.points.push(point);

  // Close out any split boundaries crossed by this step.
  const unitM = metersPerUnit(state.splitUnit);
  while (state.distanceMeters - state.lastSplitDistanceM >= unitM) {
    const overshootM = state.distanceMeters - state.lastSplitDistanceM - unitM;
    // Interpolate the boundary crossing inside this step for a fair split time.
    const boundaryActiveSec =
      state.activeGpsSec - dtSec * (overshootM / Math.max(stepM, 0.01));
    state.splits.push({
      unit: state.splits.length + 1,
      durationSec: Math.max(1, boundaryActiveSec - state.lastSplitActiveSec),
    });
    state.lastSplitDistanceM += unitM;
    state.lastSplitActiveSec = boundaryActiveSec;
  }

  emit();
}

TaskManager.defineTask(CARDIO_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const locations = (data as { locations?: Location.LocationObject[] }).locations;
  if (!locations?.length) return;
  locations.forEach(ingest);
});

async function stopOsTracking() {
  if (watcher) {
    watcher.remove();
    watcher = null;
  }
  try {
    if (await Location.hasStartedLocationUpdatesAsync(CARDIO_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(CARDIO_LOCATION_TASK);
    }
  } catch {
    // Task was never registered on this run — nothing to stop.
  }
}

export type StartTrackingResult =
  | { granted: false }
  | { granted: true; backgroundCapable: boolean };

export const cardioLocationTracker = {
  /**
   * Request permission and begin a fresh tracking session.
   * Resolves { granted: false } when the user declines location access.
   */
  async start(opts: {
    splitUnit: DistanceUnit;
    /** GPS-teleport guard; pass a higher cap for cycling. */
    maxSpeedMps?: number;
  }): Promise<StartTrackingResult> {
    await stopOsTracking();
    state = freshState();
    state.splitUnit = opts.splitUnit;
    state.maxSpeedMps = opts.maxSpeedMps ?? DEFAULT_MAX_SPEED_MPS;

    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== "granted") {
      return { granted: false };
    }

    state.tracking = true;

    try {
      await Location.startLocationUpdatesAsync(CARDIO_LOCATION_TASK, {
        accuracy: Location.Accuracy.BestForNavigation,
        activityType: Location.ActivityType.Fitness,
        timeInterval: 2000,
        distanceInterval: 3,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: "Fitfo cardio in progress",
          notificationBody: "Tracking your distance, pace, and route.",
          killServiceOnDestroy: true,
        },
      });
      state.backgroundCapable = true;
    } catch {
      // Task path unavailable — foreground watcher still gives live tracking.
      watcher = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 2000,
          distanceInterval: 3,
        },
        ingest,
      );
      state.backgroundCapable = false;
    }

    emit();
    return { granted: true, backgroundCapable: state.backgroundCapable };
  },

  /** Freeze distance accumulation (fixes keep flowing for GPS status). */
  pause() {
    if (!state.tracking || state.paused) return;
    state.paused = true;
    // Drop the anchor so travel while paused never counts as distance.
    state.lastPoint = null;
    state.currentSpeedMps = null;
    emit();
  },

  resume() {
    if (!state.tracking || !state.paused) return;
    state.paused = false;
    emit();
  },

  /** Stop the OS session and return the final snapshot. */
  async stop(): Promise<TrackerSnapshot> {
    const finalSnap = snapshot();
    state.tracking = false;
    await stopOsTracking();
    emit();
    return finalSnap;
  },

  subscribe(cb: Listener): () => void {
    listeners.add(cb);
    cb(snapshot());
    return () => {
      listeners.delete(cb);
    };
  },

  getSnapshot,
};

function getSnapshot(): TrackerSnapshot {
  return snapshot();
}

/** Safety net: kill any orphaned OS location session (e.g. after a crash). */
export async function cleanupOrphanedCardioTracking() {
  if (state.tracking) return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(CARDIO_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(CARDIO_LOCATION_TASK);
    }
  } catch {
    // Nothing registered — fine.
  }
}
