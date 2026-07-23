import type { CohortClient, CohortLead, CohortOverview } from "@/lib/coachingApi";
import { leadDisplayName } from "@/lib/coaching2on1Launch";
import { getInactiveClients } from "@/lib/coachClientActivity";

/**
 * "Needs your attention" queue for the Today view.
 *
 * Signals (each client contributes at most one item — its single most
 * urgent issue — so the queue doesn't repeat the same person):
 * 1. Billing failed (client `launch_billing.status === "lapsed"`) or a
 *    launch lead flagged `needs_help`.
 * 2. Unread messages waiting on a reply.
 * 3. Review flags (explicit coach-facing flags, e.g. injury / plan issues).
 * 4. Pending plan reviews — one aggregate row from `opts.pendingPlanReviews`.
 * 5. Inactive / slipping clients, via `coachClientActivity.getInactiveClients`
 *    (same signals used by the retention radar elsewhere in the dashboard).
 *
 * Count is simply `items.length` — no fixed target. Callers show an empty
 * state ("You're clear") when the list is empty.
 */
export type AttentionTagTone = "accent" | "yellow" | "red" | "gray";

export type AttentionActionKind =
  | "reply_message"
  | "review_checkin"
  | "review_flag"
  | "review_plan"
  | "resolve_billing"
  | "send_nudge"
  | "view_client";

export interface AttentionItem {
  id: string;
  tag: string;
  tagTone: AttentionTagTone;
  name: string;
  reason: string;
  context: string;
  time: string;
  actionLabel: string;
  actionKind: AttentionActionKind;
  clientId?: string;
}

export interface BuildAttentionItemsOptions {
  pendingPlanReviews: number;
}

const MS_MINUTE = 60_000;
const MS_HOUR = MS_MINUTE * 60;
const MS_DAY = MS_HOUR * 24;

function clientLabel(c: Pick<CohortClient, "preferred_name" | "name">): string {
  return c.preferred_name || c.name || "Client";
}

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "-";
  const diff = Date.now() - then;
  if (diff < MS_MINUTE) return "now";
  if (diff < MS_HOUR) return `${Math.round(diff / MS_MINUTE)}m`;
  if (diff < MS_DAY) return `${Math.round(diff / MS_HOUR)}h`;
  return `${Math.round(diff / MS_DAY)}d`;
}

function truncate(text: string | null | undefined, max = 72): string {
  if (!text) return "";
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Lower sorts first (more urgent). */
const PRIORITY = {
  billing: 0,
  message: 1,
  flag: 2,
  plan_reviews: 3,
  inactive: 4,
} as const;

function billingItem(client: CohortClient): AttentionItem | null {
  if (client.launch_billing?.status !== "lapsed") return null;
  return {
    id: `billing-${client.id}`,
    tag: "BILLING",
    tagTone: "red",
    name: clientLabel(client),
    reason: "billing failed",
    context: "Card declined — access may be blocked until this is fixed.",
    time: relativeTime(client.launch_billing.current_period_end),
    actionLabel: "Fix billing",
    actionKind: "resolve_billing",
    clientId: client.id,
  };
}

function needsHelpLeadItem(lead: CohortLead): AttentionItem | null {
  if (lead.pipeline_status !== "needs_help") return null;
  return {
    id: `needs-help-${lead.id}`,
    tag: "BILLING",
    tagTone: "red",
    name: lead.name?.trim() || leadDisplayName(lead) || "Lead",
    reason: "needs help joining",
    context: truncate(lead.last_inbound_text) || "Flagged in the launch pipeline.",
    time: relativeTime(lead.last_inbound_at),
    actionLabel: "Follow up",
    actionKind: "view_client",
  };
}

function messageItem(client: CohortClient): AttentionItem | null {
  if (!client.unread_message_count || client.unread_message_count <= 0) return null;
  return {
    id: `message-${client.id}`,
    tag: "MESSAGE",
    tagTone: "accent",
    name: clientLabel(client),
    reason: `sent ${client.unread_message_count === 1 ? "a message" : `${client.unread_message_count} messages`}`,
    context: truncate(client.pending_message_preview) || "Waiting on your reply.",
    time: relativeTime(client.pending_message_at),
    actionLabel: "Reply",
    actionKind: "reply_message",
    clientId: client.id,
  };
}

function flagItem(client: CohortClient): AttentionItem | null {
  if (!client.review_flags.length) return null;
  const flag = [...client.review_flags].sort((a, b) => b.severity - a.severity)[0]!;
  return {
    id: `flag-${client.id}`,
    tag: "FLAG",
    tagTone: "yellow",
    name: clientLabel(client),
    reason: "flagged for review",
    context: flag.flag_reason || flag.flag_kind.replace(/_/g, " "),
    time: "-",
    actionLabel: "Review",
    actionKind: "review_flag",
    clientId: client.id,
  };
}

function inactiveItem(client: CohortClient): AttentionItem | null {
  const [snapshot] = getInactiveClients([client]);
  if (!snapshot) return null;
  const atRisk = snapshot.reasons.includes("might_churn");
  return {
    id: `inactive-${client.id}`,
    tag: atRisk ? "AT RISK" : "CHECK-IN",
    tagTone: atRisk ? "red" : "yellow",
    name: clientLabel(client),
    reason:
      snapshot.primaryReason === "no_check_in"
        ? "missed a check-in"
        : snapshot.primaryReason === "no_workouts"
          ? "hasn't logged a workout"
          : "has gone quiet",
    context:
      client.last_activity_at != null
        ? `Last active ${relativeTime(client.last_activity_at)} ago`
        : "No recorded activity yet.",
    time: relativeTime(client.last_activity_at),
    actionLabel: "Send nudge",
    actionKind: "send_nudge",
    clientId: client.id,
  };
}

function planReviewsItem(count: number): AttentionItem | null {
  if (count <= 0) return null;
  return {
    id: "plan-reviews",
    tag: "PLANS",
    tagTone: "accent",
    name: "Plan reviews",
    reason: `${count} plan${count === 1 ? "" : "s"} waiting for review`,
    context: "AI-drafted from client intake — approve to send.",
    time: "-",
    actionLabel: "Review plans",
    actionKind: "review_plan",
  };
}

export function buildAttentionItems(
  overview: CohortOverview,
  opts: BuildAttentionItemsOptions,
): AttentionItem[] {
  const clients = overview.clients ?? [];
  const leads = overview.leads ?? [];
  const ranked: { item: AttentionItem; priority: number; at: number }[] = [];

  const push = (item: AttentionItem | null, priority: number, atIso?: string | null) => {
    if (!item) return;
    const at = atIso ? new Date(atIso).getTime() : 0;
    ranked.push({ item, priority, at: Number.isFinite(at) ? at : 0 });
  };

  for (const client of clients) {
    if (client.status !== "active") continue;

    const billing = billingItem(client);
    if (billing) {
      push(billing, PRIORITY.billing, client.launch_billing?.current_period_end);
      continue;
    }

    const message = messageItem(client);
    if (message) {
      push(message, PRIORITY.message, client.pending_message_at);
      continue;
    }

    const flag = flagItem(client);
    if (flag) {
      push(flag, PRIORITY.flag, client.created_at);
      continue;
    }

    const inactive = inactiveItem(client);
    if (inactive) {
      push(inactive, PRIORITY.inactive, client.last_activity_at);
    }
  }

  for (const lead of leads) {
    push(needsHelpLeadItem(lead), PRIORITY.billing, lead.last_inbound_at);
  }

  push(planReviewsItem(opts.pendingPlanReviews), PRIORITY.plan_reviews);

  return ranked
    .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : b.at - a.at))
    .map((r) => r.item);
}
