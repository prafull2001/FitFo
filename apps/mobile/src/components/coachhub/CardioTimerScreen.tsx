/**
 * Coaching prescribed-cardio session screen.
 *
 * Wraps the shared CardioSessionScreen engine (live GPS distance/pace/route,
 * stroke rate for rowing, calorie estimates, editable summary) and maps the
 * result onto the coaching cardio log payload. The old version of this screen
 * was a bare stopwatch that only captured duration.
 */

import { CardioSessionScreen } from "../cardio/CardioSessionScreen";
import type { ThemeMode } from "../../theme";
import type { CoachingProgramCardioSession } from "../../types";

export type CoachingCardioFinishArgs = {
  duration_min: number;
  modality: string;
  notes?: string;
  source_cardio_id: string;
  program_week: number;
  distance?: number;
  distance_unit?: "mi" | "km";
  intensity?: "easy" | "moderate" | "hard";
  calories?: number;
  avg_hr?: number;
  metrics?: Record<string, unknown>;
  route?: Array<[number, number]>;
};

type Props = {
  session: CoachingProgramCardioSession;
  weekNumber: number;
  themeMode?: ThemeMode;
  isSaving?: boolean;
  bodyWeightLbs?: number | null;
  /** Open on quick log (gym cardio) instead of live GPS tracking. */
  defaultMode?: "quick" | "live";
  /** Gym-cardio experience: machine picker + settings, no GPS/live tracking. */
  gymFirst?: boolean;
  onBack: () => void;
  onFinish: (args: CoachingCardioFinishArgs) => void;
};

export function CardioTimerScreen({
  session,
  weekNumber,
  themeMode = "dark",
  isSaving = false,
  bodyWeightLbs = null,
  defaultMode = "live",
  gymFirst = false,
  onBack,
  onFinish,
}: Props) {
  return (
    <CardioSessionScreen
      themeMode={themeMode}
      bodyWeightLbs={bodyWeightLbs}
      isSaving={isSaving}
      saveLabel="Log it"
      defaultMode={defaultMode}
      gymFirst={gymFirst}
      prescribed={{
        modality: session.modality,
        allowModalityChange: Boolean(session.allow_client_modality),
        goalMin: session.duration_min || 20,
        notes: session.notes ?? undefined,
      }}
      onCancel={onBack}
      onFinish={(result) => {
        // Session notes from the user win; fall back to the prescription note
        // so the coach still sees context on the log (old behavior).
        onFinish({
          // Coaching API caps duration at 360 min.
          duration_min: Math.min(result.durationMin, 360),
          modality: result.modality.trim() || session.modality,
          notes: result.notes ?? session.notes ?? undefined,
          source_cardio_id: session.id,
          program_week: weekNumber,
          distance: result.distance,
          distance_unit: result.distanceUnit,
          intensity: result.intensity,
          calories: result.calories,
          avg_hr: result.avgHr,
          metrics: result.metrics,
          route: result.route,
        });
      }}
    />
  );
}
