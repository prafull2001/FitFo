"use client";

import { ProgramsPanel } from "../ProgramsPanel";
import type { CohortClient } from "@/lib/coachingApi";

export interface PlansPanelProps {
  clients: CohortClient[];
  initialClientId?: string | null;
  initialReviewClientId?: string | null;
  initialEditorTab?: "workout" | "cardio" | "nutrition" | null;
  onInitialReviewHandled?: () => void;
  onInitialClientHandled?: () => void;
  onInitialEditorTabHandled?: () => void;
  onPlanReviewResolved?: () => void;
  onNutritionPlanCreated?: () => void;
  onOpenClientMessage?: (clientId: string, messageId?: string) => void;
  onClientRemoved?: (clientId: string) => void;
}

/**
 * Chrome wrapper around `ProgramsPanel` — matches the design's Plans page
 * frame (centered 1180px column) without touching the launch/build/review
 * editor flow, which stays in `ProgramsPanel`.
 */
export function PlansPanel(props: PlansPanelProps) {
  return (
    <div className="mx-auto w-full max-w-[1180px] pb-4 md:pb-6">
      <ProgramsPanel {...props} />
    </div>
  );
}
