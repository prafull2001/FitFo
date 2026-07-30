/**
 * General "Log cardio" flow (launched from the Create menu in App.tsx).
 *
 * Hosts the shared CardioSessionScreen engine: live GPS distance/pace/route
 * for outdoor sessions, stroke rate for rowing, live calorie estimates, and
 * an editable summary — then persists via onComplete (cardio log + strength-style
 * celebration in App.tsx).
 */

import { useCallback, useState } from "react";
import { Alert } from "react-native";

import { FitFoModal } from "../lib/appInsets";
import type { RecentCardioSession } from "../lib/cardio/cardioCompletedWorkout";
import {
  CardioSessionScreen,
  type CardioSessionResult,
} from "./cardio/CardioSessionScreen";
import type { ThemeMode } from "../theme";

interface LogCardioModalProps {
  visible: boolean;
  themeMode?: ThemeMode;
  bodyWeightLbs?: number | null;
  /** Recent sessions for one-tap repeat in the quick-log setup. */
  recentSessions?: RecentCardioSession[];
  onClose: () => void;
  onComplete: (result: CardioSessionResult) => Promise<void>;
}

export function LogCardioModal({
  visible,
  themeMode = "dark",
  bodyWeightLbs = null,
  recentSessions,
  onClose,
  onComplete,
}: LogCardioModalProps) {
  const [isSaving, setIsSaving] = useState(false);

  const handleFinish = useCallback(
    async (result: CardioSessionResult) => {
      setIsSaving(true);
      try {
        await onComplete(result);
      } catch (e: unknown) {
        Alert.alert(
          "Couldn't save cardio",
          e instanceof Error ? e.message : "Try again in a moment.",
        );
      } finally {
        setIsSaving(false);
      }
    },
    [onComplete],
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
          recentSessions={recentSessions}
          onCancel={onClose}
          onFinish={(result) => void handleFinish(result)}
        />
      ) : null}
    </FitFoModal>
  );
}
