import { useCallback, useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { fetchAppVersionRequirements } from "../lib/api";
import {
  getAppVersionPlatform,
  getBundledMinimumSupportedVersion,
  getNativeAppVersion,
  isUpdateRequiredForVersion,
  maxAppVersion,
} from "../lib/appVersion";

export type AppVersionGateState = "checking" | "allowed" | "blocked";

const VERSION_GATE_MAX_WAIT_MS = 20_000;

export function useAppVersionGate(): AppVersionGateState {
  const [gate, setGate] = useState<AppVersionGateState>("checking");
  const [timedOut, setTimedOut] = useState(false);

  const evaluate = useCallback(async () => {
    const currentVersion = getNativeAppVersion();
    const platform = getAppVersionPlatform();
    const bundledMinimum = getBundledMinimumSupportedVersion();

    try {
      const requirements = await fetchAppVersionRequirements({
        appVersion: currentVersion,
        platform,
      });
      const minimum = maxAppVersion(
        requirements.minimum_supported_version,
        bundledMinimum,
      );
      const blocked =
        requirements.update_required ||
        isUpdateRequiredForVersion(currentVersion, minimum);
      setGate(blocked ? "blocked" : "allowed");
    } catch {
      // Fail closed against the bundled floor so v1 builds cannot bypass mando offline.
      setGate(
        isUpdateRequiredForVersion(currentVersion, bundledMinimum)
          ? "blocked"
          : "allowed",
      );
    }
  }, []);

  useEffect(() => {
    void evaluate();
  }, [evaluate]);

  useEffect(() => {
    if (gate !== "checking") {
      setTimedOut(false);
      return;
    }
    const id = setTimeout(() => setTimedOut(true), VERSION_GATE_MAX_WAIT_MS);
    return () => clearTimeout(id);
  }, [gate]);

  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      if (next === "active") {
        void evaluate();
      }
    };
    const subscription = AppState.addEventListener("change", onChange);
    return () => subscription.remove();
  }, [evaluate]);

  if (timedOut && gate === "checking") {
    return "allowed";
  }

  return gate;
}
