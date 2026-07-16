import { NativeEventEmitter, NativeModules, Platform } from "react-native";

import type {
  AppleWatchBridgeEvent,
  AppleWatchWorkoutCommand,
  AppleWatchWorkoutSnapshot,
} from "./protocol";
import { isAppleWatchWorkoutCommand } from "./protocol";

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
  clearWorkout(sessionId: string): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

const native: AppleWatchNativeModule | undefined =
  Platform.OS === "ios"
    ? (NativeModules.AppleWatchModule as AppleWatchNativeModule | undefined)
    : undefined;

const emitter = native ? new NativeEventEmitter(NativeModules.AppleWatchModule) : null;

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

  async clearWorkout(sessionId: string): Promise<void> {
    await native?.clearWorkout(sessionId);
  },

  subscribe(listener: (event: AppleWatchBridgeEvent) => void): () => void {
    if (!emitter) return () => undefined;
    const subscription = emitter.addListener("AppleWatchEvent", (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const event = raw as AppleWatchBridgeEvent;
      if (event.kind === "command" && !isAppleWatchWorkoutCommand(event.command)) {
        return;
      }
      listener(event);
    });
    return () => subscription.remove();
  },
};

export type { AppleWatchWorkoutCommand, AppleWatchWorkoutSnapshot };
