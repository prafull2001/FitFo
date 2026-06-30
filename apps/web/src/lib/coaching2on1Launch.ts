/** Shared Jacob & Nuno 2:1 launch helpers for the coach overview. */

import { issueLaunchAccessCode } from "@/lib/coachingApi";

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
  community_access_code?: string | null;
  created_at?: string | null;
}

export interface LaunchOverviewStats {
  total: number;
  paid: number;
  needs_help: number;
  need_first_text: number;
  in_conversation: number;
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

const SENDBLUE_NUMBER_DISPLAY = "+1 (845) 866-5930";
const COACHES = ["Jacob", "Nuno"] as const;

function coachForLead(phone: string | null | undefined, name: string | null | undefined): string {
  const seed = `${phone || ""}${name || ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COACHES[hash % COACHES.length];
}

function optInMessage(phone: string | null | undefined, name: string | null | undefined): string {
  const first = ((name || "").trim().split(/\s+/)[0] || "").trim().toLowerCase();
  const coach = coachForLead(phone, name).toLowerCase();
  const opener = first ? `yo ${first} its ${coach}` : `yo its ${coach}`;
  return (
    `${opener}. you reserved a spot for our launch - we're setting up the first group now.\n\n` +
    `text FITFO to ${SENDBLUE_NUMBER_DISPLAY} when you're ready and we'll get you in.`
  );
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
    `${opener}. your access code is ${accessCode}.\n\n` +
    `download the fitfo app, create an account, and enter that code to join jacob & nuno. lmk if you need help`
  );
}

export function launchSmsMessage(
  phone: string | null | undefined,
  name: string | null | undefined,
  accessCode?: string | null,
): string {
  const code = (accessCode || "").trim();
  if (code) return accessCodeMessage(phone, name, code);
  return optInMessage(phone, name);
}

export function launchSmsHref(
  phone: string | null | undefined,
  name: string | null | undefined,
  accessCode?: string | null,
): string | null {
  const to = (phone || "").replace(/[^\d+]/g, "");
  if (to.replace(/\D/g, "").length < 7) return null;
  return `sms:${to}?&body=${encodeURIComponent(launchSmsMessage(phone, name, accessCode))}`;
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

/** Open Messages with a launch outreach text, minting an access code when needed. */
export async function openLaunchLeadSms(options: {
  phone: string | null | undefined;
  name: string | null | undefined;
  leadId?: string | null;
  existingAccessCode?: string | null;
  auth?: "admin" | "coach";
  onNotice?: (message: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  const {
    phone,
    name,
    leadId,
    existingAccessCode,
    auth = "admin",
    onNotice,
    onError,
  } = options;

  let accessCode = (existingAccessCode || "").trim() || undefined;
  if (leadId) {
    try {
      accessCode = await issueLaunchAccessCode(leadId, accessCode, auth);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Could not get access code");
      return;
    }
  }

  const href = launchSmsHref(phone, name, accessCode);
  if (!href) {
    onError?.("No valid phone number");
    return;
  }

  const body = launchSmsMessage(phone, name, accessCode);
  const copied = await copyText(body);
  window.location.href = href;
  onNotice?.(
    copied
      ? "Message copied. Paste it into Messages if it didn't fill automatically."
      : "Messages opened. Paste the outreach text manually if needed.",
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
