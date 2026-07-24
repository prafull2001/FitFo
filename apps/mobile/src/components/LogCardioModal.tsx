/**
 * General "Log cardio" flow (launched from the Create menu in App.tsx).
 *
 * Hosts the shared CardioSessionScreen engine: live GPS distance/pace/route
 * for outdoor sessions, stroke rate for rowing, live calorie estimates, and
 * an editable summary — then persists the full detail set to /cardio-logs.
 */

import { useCallback, useState } from "react";
import { Alert } from "react-native";

import { FitFoModal } from "../lib/appInsets";
import {
  CardioSessionScreen,
  type CardioSessionResult,
} from "./cardio/CardioSessionScreen";
import { createCardioLog, type CardioLogRecord } from "../lib/api";
import { syncCardioWorkoutToAppleHealth } from "../lib/appleHealthService";
import { normalizeModalityKey } from "../lib/cardio/cardioMetrics";
import type { ThemeMode } from "../theme";

interface LogCardioModalProps {
  visible: boolean;
  accessToken: string;
  themeMode?: ThemeMode;
  bodyWeightLbs?: number | null;
  onClose: () => void;
  onSaved?: (log: CardioLogRecord) => void;
}

export function LogCardioModal({
  visible,
  accessToken,
  themeMode = "dark",
  bodyWeightLbs = null,
  onClose,
  onSaved,
}: LogCardioModalProps) {
  const [isSaving, setIsSaving] = useState(false);

  const handleFinish = useCallback(
    async (result: CardioSessionResult) => {
      setIsSaving(true);
      try {
        const log = await createCardioLog(accessToken, {
          modality: result.modality,
          durationMin: result.durationMin,
          distance: result.distance,
          distanceUnit: result.distanceUnit,
          intensity: result.intensity,
          calories: result.calories,
          avgHr: result.avgHr,
          notes: result.notes,
          bodyWeightLbs: bodyWeightLbs ?? undefined,
          metrics: result.metrics,
          route: result.route,
          source: result.source,
        });
        // Sessions tracked live in Fitfo count toward Apple Watch rings /
        // Fitness. Quick logs skip this — they're usually already recorded by
        // the athlete's watch or WHOOP, and writing again would double-count.
        if (result.source === "gps" || result.source === "timer") {
          const distanceMeters =
            result.distance != null && result.distanceUnit != null
              ? result.distance * (result.distanceUnit === "mi" ? 1609.344 : 1000)
              : null;
          void syncCardioWorkoutToAppleHealth({
            modality: normalizeModalityKey(result.modality),
            startedAtMs: result.startedAtMs,
            endedAtMs: result.endedAtMs,
            activeCaloriesKcal: result.calories ?? null,
            distanceMeters,
            indoor: result.source !== "gps",
          });
        }
        onSaved?.(log);
        onClose();
      } catch (e: unknown) {
        Alert.alert(
          "Couldn't save cardio",
          e instanceof Error ? e.message : "Try again in a moment.",
        );
      } finally {
        setIsSaving(false);
      }
    },
    [accessToken, bodyWeightLbs, onClose, onSaved],
  );

  return (
    <FitFoModal
      visible={visible}
      animationType="slide"
      // fullScreen is more reliable after dismissing Create workout's
      // overFullScreen modal than pageSheet (which iOS often silently drops).
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      {visible ? (
        <CardioSessionScreen
          themeMode={themeMode}
          bodyWeightLbs={bodyWeightLbs}
          isSaving={isSaving}
          onCancel={onClose}
          onFinish={(result) => void handleFinish(result)}
        />
      ) : null}
    </FitFoModal>
  );
}
