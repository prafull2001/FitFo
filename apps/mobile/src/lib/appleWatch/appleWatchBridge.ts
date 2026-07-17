import { NativeEventEmitter, NativeModules, Platform } from "react-native";

import type {
  AppleWatchBridgeEvent,
  AppleWatchLiveMetrics,
  AppleWatchWorkoutCommand,
  AppleWatchWorkoutSnapshot,
} from "./protocol";
import {
  isAppleWatchLiveMetrics,
  isAppleWatchWorkoutCommand,
} from "./protocol";

interface AppleWatchNativeModule {
  getStatus(): Promise<{
    supported: boolean;
    activated: boolean;
    paired: boolean;
    installed: boolean;
    reachable: boolean;
  }>;
  updateSnapshot(snapshot: AppleWatchWorkoutSnapshot): Promise<{ queued: boolean }>;
  acknowledgeCommand(messageId: string, revision: number): Promise<void>;
  clearWorkout(sessionId: string, reason: string | null): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const native: AppleWatchNativeModule | undefined =
  Platform.OS === "ios"
    ? (NativeModules.AppleWatchModule as AppleWatchNativeModule | undefined)
    : undefined;

const emitter = native ? new NativeEventEmitter(NativeModules.AppleWatchModule) : null;

function parseBridgeEvent(raw: unknown): AppleWatchBridgeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as Record<string, unknown>;
  if (event.kind === "command") {
    if (!isAppleWatchWorkoutCommand(event.command)) return null;
    return { kind: "command", command: event.command };
  }
  if (event.kind === "metrics") {
    const metrics = event.metrics;
    if (!isAppleWatchLiveMetrics(metrics)) return null;
    return {
      kind: "metrics",
      metrics: {
        sessionId: metrics.sessionId,
        heartRateBpm: metrics.heartRateBpm,
        activeCaloriesKcal: metrics.activeCaloriesKcal,
        averageHeartRateBpm:
          typeof metrics.averageHeartRateBpm === "number"
            ? metrics.averageHeartRateBpm
            : null,
        maxHeartRateBpm:
          typeof metrics.maxHeartRateBpm === "number"
            ? metrics.maxHeartRateBpm
            : null,
      },
    };
  }
  if (event.kind === "reachability" && typeof event.reachable === "boolean") {
    return { kind: "reachability", reachable: event.reachable };
  }
  if (
    event.kind === "activation" &&
    typeof event.activated === "boolean" &&
    typeof event.paired === "boolean" &&
    typeof event.installed === "boolean"
  ) {
    return {
      kind: "activation",
      activated: event.activated,
      paired: event.paired,
      installed: event.installed,
    };
  }
  if (
    event.kind === "error" &&
    typeof event.code === "string" &&
    typeof event.message === "string"
  ) {
    return { kind: "error", code: event.code, message: event.message };
  }
  return null;
}

export const AppleWatchBridge = {
  isAvailable(): boolean {
    return Boolean(native);
  },

  async getStatus() {
    if (!native) {
      return {
        supported: false,
        activated: false,
        paired: false,
        installed: false,
        reachable: false,
      };
    }
    return native.getStatus();
  },

  async updateSnapshot(snapshot: AppleWatchWorkoutSnapshot): Promise<boolean> {
    if (!native) return false;
    const result = await native.updateSnapshot(snapshot);
    return result.queued;
  },

  async acknowledgeCommand(messageId: string, revision: number): Promise<void> {
    await native?.acknowledgeCommand(messageId, revision);
  },

  /**
   * Tears down the watch-side session. The reason decides what happens to the
   * HealthKit workout the watch recorded: "finished" saves it, "discarded"
   * (or unknown) throws it away.
   */
  async clearWorkout(
    sessionId: string,
    reason: "finished" | "discarded" | null = null,
  ): Promise<void> {
    await native?.clearWorkout(sessionId, reason);
  },

  subscribe(listener: (event: AppleWatchBridgeEvent) => void): () => void {
    if (!emitter) return () => undefined;
    const subscription = emitter.addListener("AppleWatchEvent", (raw: unknown) => {
      const event = parseBridgeEvent(raw);
      if (!event) return;
      listener(event);
    });
    return () => subscription.remove();
  },
};

export type {
  AppleWatchLiveMetrics,
  AppleWatchWorkoutCommand,
  AppleWatchWorkoutSnapshot,
};
