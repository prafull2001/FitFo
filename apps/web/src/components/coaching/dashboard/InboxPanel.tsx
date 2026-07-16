"use client";

import { CoachMessagesPanel } from "../CoachMessagesPanel";
import type { CohortClient } from "@/lib/coachingApi";

export interface InboxPanelProps {
  clients: CohortClient[];
  onAddClient?: () => void;
  initialClientId?: string | null;
  initialMessageId?: string | null;
  onInitialMessageHandled?: () => void;
  onInitialClientHandled?: () => void;
  onClientUnreadCleared?: (clientId: string) => void;
  onOpenClientProgram?: (clientId: string) => void;
  onOpenClientProfile?: (clientId: string) => void;
  onOpenClientCheckIns?: (clientId: string) => void;
}

/**
 * Chrome wrapper around `CoachMessagesPanel` — fills the full-height inbox
 * frame (no page padding/max-width, edge to edge like the design's list +
 * thread + client-context columns) instead of the shell's default centered
 * content column. All chat domain logic stays in `CoachMessagesPanel`.
 */
export function InboxPanel(props: InboxPanelProps) {
  return (
    <div className="h-full px-3 py-3">
      <CoachMessagesPanel {...props} containerClassName="flex h-full gap-1.5" />
    </div>
  );
}
