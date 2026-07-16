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
 * frame edge-to-edge (list + thread + client-context) like the design.
 * All chat domain logic stays in `CoachMessagesPanel`.
 */
export function InboxPanel(props: InboxPanelProps) {
  return (
    <div className="h-full min-h-0 overflow-hidden">
      <CoachMessagesPanel {...props} containerClassName="flex h-full min-h-0" />
    </div>
  );
}
