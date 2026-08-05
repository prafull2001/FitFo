"use client";

import { CoachMessagesPanel } from "../CoachMessagesPanel";
import type { CohortClient } from "@/lib/coachingApi";
import type { DirectReplyState } from "./inboxStatus";

export interface InboxPanelProps {
  coachId: string;
  clients: CohortClient[];
  onAddClient?: () => void;
  initialClientId?: string | null;
  /** Open a specific chat room by id (e.g. Outreach → Open DM). */
  initialRoomId?: string | null;
  initialMessageId?: string | null;
  onInitialMessageHandled?: () => void;
  onInitialClientHandled?: () => void;
  onInitialRoomHandled?: () => void;
  onClientUnreadCleared?: (clientId: string) => void;
  onCoachRepliedToClient?: (clientId: string) => void;
  onClientReplyStateChanged?: (clientId: string, state: DirectReplyState) => void;
  onOpenClientProgram?: (clientId: string) => void;
  onOpenClientProfile?: (clientId: string) => void;
  onOpenClientCheckIns?: (clientId: string) => void;
  /** Fired when the open private DM client changes (or clears). */
  onActiveDirectClientChange?: (clientId: string | null) => void;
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
