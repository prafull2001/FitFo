/** Shared Jacob & Nuno 2:1 launch helpers for the coach overview. */

import { resolveLaunchAccessCode, resolveLaunchLink } from "@/lib/coachingApi";

export interface LaunchLeadFields {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  pipeline_status?: string | null;
  texted_in_at?: string | null;
  last_inbound_at?: string | null;
  last_inbound_text?: string | null;
  last_inbound_intent?: string | null;
  launch_paid_at?: string | null;
  card_saved_at?: string | null;
  launch_subscription_id?: string | null;
  community_access_code?: string | null;
  created_at?: string | null;
  code_redeemed_at?: string | null;
  outreach_count?: number | null;
  inbound_count?: number | null;
  notified_at?: string | null;
  email_notified_at?: string | null;
}

/**
 * A real phone number, or null. Failed-payment recovery and the roster importer
 * fill the NOT NULL `phone` column with a `no-phone:<email>` placeholder when
 * only an email is known — that string must never surface as a name, contact,
 * or tel/sms link.
 */
export function realLeadPhone(lead: LaunchLeadFields): string | null {
  const phone = lead.phone?.trim();
  if (!phone || phone.toLowerCase().startsWith("no-phone:")) return null;
  return phone;
}

/** Best contact detail for a lead: a real phone, else the email. */
export function leadContact(lead: LaunchLeadFields): string | null {
  return realLeadPhone(lead) || lead.email?.trim() || null;
}

/** Display name for a lead: real name, else a contact detail, else "Unknown". */
export function leadDisplayName(lead: LaunchLeadFields): string {
  return lead.name?.trim() || leadContact(lead) || "Unknown";
}

export function leadHasCardOnFile(lead: LaunchLeadFields): boolean {
  return Boolean(lead.card_saved_at || lead.launch_paid_at);
}

/** Card saved, not charged yet — Stripe hold until launch. */
export function leadPaymentOnHold(lead: LaunchLeadFields): boolean {
  return Boolean(lead.card_saved_at) && !lead.launch_paid_at && !lead.code_redeemed_at;
}

export function leadOutreachCount(lead: LaunchLeadFields): number {
  const counted = Number(lead.outreach_count ?? 0);
  if (counted > 0) return counted;
  if (lead.notified_at || lead.email_notified_at) return 1;
  return 0;
}

export type LaunchRosterFilter =
  | "all"
  | "paid"
  | "on_hold"
  | "card_down"
  | "no_card"
  | "failed"
  | "in_conversation"
  | "needs_help"
  | "joined"
  | "never_reached";

export const LAUNCH_ROSTER_FILTER_LABELS: Record<LaunchRosterFilter, string> = {
  all: "All",
  paid: "Paid",
  on_hold: "On hold",
  card_down: "Card down",
  no_card: "No card",
  failed: "Failed / lapsed",
  in_conversation: "In conversation",
  needs_help: "Needs help",
  joined: "Joined",
  never_reached: "Never reached",
};

export function matchesLaunchRosterFilter(
  lead: LaunchLeadFields,
  filter: LaunchRosterFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "paid":
      return Boolean(lead.launch_paid_at);
    case "on_hold":
      return leadPaymentOnHold(lead);
    case "card_down":
      return leadHasCardOnFile(lead);
    case "no_card":
      return !leadHasCardOnFile(lead) && !lead.code_redeemed_at;
    case "failed":
      return lead.pipeline_status === "needs_help";
    case "in_conversation":
      return Boolean(lead.texted_in_at) && !lead.launch_paid_at && !lead.code_redeemed_at;
    case "needs_help":
      return lead.pipeline_status === "needs_help";
    case "joined":
      return Boolean(lead.code_redeemed_at);
    case "never_reached":
      return (
        leadOutreachCount(lead) === 0 &&
        !lead.texted_in_at &&
        !lead.launch_paid_at
      );
    default:
      return true;
  }
}

export interface LaunchOverviewStats {
  total: number;
  paid: number;
  joined: number;
  recurring?: number;
  cancel_pending?: number;
  no_billing?: number;
  lapsed?: number;
  needs_help: number;
  need_first_text: number;
  in_conversation: number;
  card_down?: number;
  on_hold?: number;
  no_card?: number;
  never_reached?: number;
  collected_mrr_cents: number;
  projected_mrr_cents: number;
  sendblue_configured?: boolean;
  sendblue_number?: string | null;
}

export const LAUNCH_PIPELINE_META: Record<string, { label: string; className: string }> = {
  texted_in: { label: "Texted in", className: "bg-sky-500/10 text-sky-300 border-sky-500/20" },
  sent_link: { label: "Link sent", className: "bg-indigo-500/10 text-indigo-300 border-indigo-500/20" },
  ready: { label: "Ready", className: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20" },
  paid: { label: "Paid", className: "bg-primary/15 text-primary border-primary/30" },
  needs_help: { label: "Needs help", className: "bg-amber-500/10 text-amber-300 border-amber-500/20" },
};

const COACHES = ["Jacob", "Nuno"] as const;
const SUPPORT_EMAIL = "support@fitfo.app";
const LAUNCH_CALL_LINE = "8PM EST tomorrow (Friday)";

function coachForLead(phone: string | null | undefined, name: string | null | undefined): string {
  const seed = `${phone || ""}${name || ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COACHES[hash % COACHES.length];
}

function accessCodeMessage(
  phone: string | null | undefined,
  name: string | null | undefined,
  accessCode: string,
): string {
  const first = ((name || "").trim().split(/\s+/)[0] || "").trim().toLowerCase();
  const coach = coachForLead(phone, name).toLowerCase();
  const opener = first ? `yo ${first} its ${coach}` : `yo its ${coach}`;
  return (
    `${opener}, stoked to have you in.\n\n` +
    `the call is ${LAUNCH_CALL_LINE}.\n\n` +
    `your access code:\n${accessCode}\n\n` +
    `download the fitfo app, create your account, and enter that code to join jacob & nuno.\n\n` +
    `questions? reply here.\n\n` +
    `billing or anything bigger:\n${SUPPORT_EMAIL}`
  );
}

function launchLinkMessage(
  phone: string | null | undefined,
  name: string | null | undefined,
  link: string,
): string {
  const first = ((name || "").trim().split(/\s+/)[0] || "").trim().toLowerCase();
  const coach = coachForLead(phone, name).toLowerCase();
  const opener = first ? `yo ${first} its ${coach}` : `yo its ${coach}`;
  return (
    `${opener}. stoked you're in.\n\n` +
    `the call is ${LAUNCH_CALL_LINE}.\n\n` +
    `get your access code here:\n${link.trim()}\n\n` +
    `questions about pricing, the app, or the call? reply here.\n\n` +
    `billing or anything bigger:\n${SUPPORT_EMAIL}`
  );
}

export function launchLinkSmsMessage(
  phone: string | null | undefined,
  name: string | null | undefined,
  link: string,
): string {
  return launchLinkMessage(phone, name, link);
}

export function launchSmsMessage(
  phone: string | null | undefined,
  name: string | null | undefined,
  accessCode: string,
): string {
  return accessCodeMessage(phone, name, accessCode.trim());
}

export function launchSmsHref(
  phone: string | null | undefined,
  name: string | null | undefined,
  body: string,
): string | null {
  const to = (phone || "").replace(/[^\d+]/g, "");
  if (to.replace(/\D/g, "").length < 7) return null;
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}

/** @deprecated Pass the full message body instead. */
export function launchSmsHrefWithAccessCode(
  phone: string | null | undefined,
  name: string | null | undefined,
  accessCode: string,
): string | null {
  return launchSmsHref(phone, name, launchSmsMessage(phone, name, accessCode));
}

export function canLaunchSms(phone: string | null | undefined): boolean {
  const to = (phone || "").replace(/[^\d+]/g, "");
  return to.replace(/\D/g, "").length >= 7;
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  if (typeof document === "undefined") return false;
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textArea);
  }
}

/** Open Messages with a launch outreach text, minting a fresh access code or launch link. */
export async function openLaunchLeadSms(options: {
  phone: string | null | undefined;
  name: string | null | undefined;
  leadId?: string | null;
  hasCardOnFile?: boolean;
  auth?: "admin" | "coach";
  adminChannel?: "business" | "notifications";
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  const {
    phone,
    name,
    leadId,
    hasCardOnFile = false,
    auth = "admin",
    adminChannel = "business",
    onNotice,
    onError,
  } = options;

  let body: string;
  let noticeDetail: string;

  try {
    if (hasCardOnFile) {
      const accessCode = await resolveLaunchAccessCode({
        leadId,
        phone,
        auth,
        adminChannel,
      });
      body = launchSmsMessage(phone, name, accessCode);
      noticeDetail = `access code ${accessCode}`;
    } else {
      const link = await resolveLaunchLink({
        leadId,
        phone,
        auth,
        adminChannel,
      });
      body = launchLinkSmsMessage(phone, name, link);
      noticeDetail = "launch link";
    }
  } catch (err) {
    onError?.(err instanceof Error ? err.message : "Could not prepare message");
    return;
  }

  const href = launchSmsHref(phone, name, body);
  if (!href) {
    onError?.("No valid phone number");
    return;
  }

  const copied = await copyText(body);
  window.location.href = href;
  onNotice?.(
    copied
      ? `Message copied (${noticeDetail}). Paste into Messages if it didn't fill automatically.`
      : `Messages opened. Paste the text with ${noticeDetail} if needed.`,
  );
}

export function launchLeadPriority(lead: LaunchLeadFields): number {
  if (lead.launch_paid_at) return 50;
  if (lead.pipeline_status === "needs_help") return 0;
  if (!lead.texted_in_at && !lead.pipeline_status) return 1;
  if (lead.pipeline_status === "sent_link" || lead.pipeline_status === "ready") return 2;
  if (lead.texted_in_at) return 3;
  return 4;
}

export function matchesLaunchLeadSearch(lead: LaunchLeadFields, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    lead.name,
    lead.phone,
    lead.email,
    lead.last_inbound_text,
    lead.last_inbound_intent,
    lead.pipeline_status,
    lead.community_access_code,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export function formatLaunchRelative(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "-";
  const mins = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
