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

export interface AppVersionGate {
  state: AppVersionGateState;
  recheck: () => Promise<void>;
}

/** After this, stop spinning and enforce the bundled floor (never fail-open). */
const VERSION_GATE_MAX_WAIT_MS = 12_000;

function gateFromVersions(
  currentVersion: string,
  minimumSupportedVersion: string,
): Exclude<AppVersionGateState, "checking"> {
  return isUpdateRequiredForVersion(currentVersion, minimumSupportedVersion)
    ? "blocked"
    : "allowed";
}

export function useAppVersionGate(): AppVersionGate {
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
      // Fail closed against the bundled floor — never let old builds through offline.
      setGate(gateFromVersions(currentVersion, bundledMinimum));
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
    return {
      state: gateFromVersions(
        getNativeAppVersion(),
        getBundledMinimumSupportedVersion(),
      ),
      recheck: evaluate,
    };
  }

  return { state: gate, recheck: evaluate };
}
