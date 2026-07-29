import type { CohortClient } from "@/lib/coachingApi";

import { DASHBOARD } from "./dashboardTheme";
import { clientHealth } from "./health";

export type InboxStatusTone = {
  label: string;
  color: string;
  bg: string;
};

export type DirectReplyState = {
  awaiting: boolean;
  preview: string | null;
  at: string | null;
};

/** Derive a conversation status chip from real roster signals — omit when nothing fits. */
export function inboxStatusForClient(client: CohortClient): InboxStatusTone | null {
  const billing = client.launch_billing?.status?.toLowerCase() ?? "";
  if (billing === "lapsed" || billing === "failed" || billing.includes("decline")) {
    return { label: "BILLING ISSUE", color: DASHBOARD.red, bg: DASHBOARD.redBg };
  }

  const planFlag = (client.review_flags ?? []).some((f) => {
    const kind = (f.flag_kind || "").toLowerCase();
    const reason = (f.flag_reason || "").toLowerCase();
    return (
      kind.includes("plan") ||
      kind.includes("program") ||
      reason.includes("program") ||
      reason.includes("plan")
    );
  });
  if (planFlag) {
    return { label: "PROGRAM REQUESTED", color: DASHBOARD.accentSoft, bg: DASHBOARD.accentTagBg };
  }

  if (waitingOnYou(client)) {
    return { label: "NEEDS REPLY", color: DASHBOARD.accentSoft, bg: DASHBOARD.accentTagBg };
  }

  const checkins = client.weekly_check_ins ?? [];
  const latest = checkins[0] as { submitted_at?: string | null; status?: string } | undefined;
  if (latest && !latest.submitted_at) {
    return { label: "CHECK-IN", color: DASHBOARD.yellow, bg: DASHBOARD.yellowBg };
  }

  const health = clientHealth(client);
  if (health.key === "at_risk") {
    return { label: "AT RISK", color: DASHBOARD.red, bg: DASHBOARD.redBg };
  }
  if (health.key === "new" || health.key === "other") {
    return { label: "ONBOARDING", color: DASHBOARD.gray, bg: DASHBOARD.grayBg };
  }

  // Last activity with no unread → waiting on client (soft signal)
  if (client.last_direct_message_at || client.pending_message_at) {
    return { label: "WAITING ON CLIENT", color: DASHBOARD.gray, bg: DASHBOARD.grayBg };
  }

  return null;
}

/** Direct thread needs a coach reply — client sent the latest message. */
export function waitingOnYou(client: CohortClient): boolean {
  // Current API payloads explicitly provide the authoritative reply state.
  if (typeof client.awaiting_coach_reply === "boolean") {
    return client.awaiting_coach_reply;
  }
  // Older payloads only surfaced unread, so retain that compatibility fallback.
  return (client.unread_message_count ?? 0) > 0;
}
