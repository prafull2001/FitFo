import { useCallback, useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { fetchAppVersionRequirements } from "../lib/api";
import {
  getAppVersionPlatform,
  getNativeAppVersion,
  isAppVersionBelow,
} from "../lib/appVersion";

export type AppVersionGateState = "checking" | "allowed" | "blocked";

export function useAppVersionGate(): AppVersionGateState {
  const [gate, setGate] = useState<AppVersionGateState>("checking");

  const evaluate = useCallback(async () => {
    const currentVersion = getNativeAppVersion();
    const platform = getAppVersionPlatform();

    try {
      const requirements = await fetchAppVersionRequirements({
        appVersion: currentVersion,
        platform,
      });
      const blocked =
        requirements.update_required ||
        isAppVersionBelow(
          currentVersion,
          requirements.minimum_supported_version,
        );
      setGate(blocked ? "blocked" : "allowed");
    } catch {
      // Fail open when offline or the API is unreachable.
      setGate("allowed");
    }
  }, []);

  useEffect(() => {
    void evaluate();
  }, [evaluate]);

  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      if (next === "active") {
        void evaluate();
      }
    };
    const subscription = AppState.addEventListener("change", onChange);
    return () => subscription.remove();
  }, [evaluate]);

  return gate;
}
