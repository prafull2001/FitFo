"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import { formatPresaleAudienceQuizSummary } from "@/lib/presaleAudienceQuiz";
import type { PresaleAudienceQuizAnswers } from "@/lib/presaleAudienceQuiz";
import { fetch2on1LaunchLeads } from "@/lib/coachingApi";
import { canLaunchSms, openLaunchLeadSms, leadHasCardOnFile } from "@/lib/coaching2on1Launch";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";

const ADMIN_API = "/api/admin/notifications/2on1-presale";
const BILLING_API = "/api/admin/notifications/2on1-presale/backfill-billing";
const CHARGE_API = "/api/admin/notifications/2on1-presale/charge-launch";
const EMAIL_BLAST_API = "/api/admin/notifications/2on1-presale/email-blast";
const TEST_EMAIL_API = "/api/admin/notifications/test-email";
const CONFIRMATION_EMAIL_API =
  "/api/admin/notifications/2on1-presale/resend-confirmation-emails";

const DEFAULT_MESSAGE =
  "fitfo 2:1 coaching is live 🔥 two coaches, one you. lock your founding spot: https://www.fitfo.app/app\n\nreply STOP to opt out.";

const MESSAGE_MAX = 1200;

async function parseApiResponse<T>(res: Response): Promise<T & { detail?: string }> {
  const text = await res.text();
  if (!text) return {} as T & { detail?: string };
  try {
    return JSON.parse(text) as T & { detail?: string };
  } catch {
    throw new Error(text.slice(0, 120) || `Request failed (${res.status}).`);
  }
}

// Sendblue inbound line. Manual texts drive opt-in; once people text FITFO here,
// Sendblue (inbound-first) handles setup/support without burning outbound limits.
const SENDBLUE_NUMBER_DISPLAY = "+1 (845) 866-5930";
const SENDBLUE_NUMBER_E164 = "+18458665930";

const COACHES = ["Jacob", "Nuno"] as const;

/** Stable per-lead coach pick (Jacob or Nuno) so the text doesn't flip on re-render. */
function coachForLead(phone: string | null, name: string | null): string {
  const seed = `${phone || ""}${name || ""}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COACHES[hash % COACHES.length];
}

interface PresaleLead {
  id: string;
  name: string | null;
  phone: string | null;
  email?: string | null;
  source: string | null;
  notified_at: string | null;
  created_at: string | null;
  pipeline_status?: string | null;
  texted_in_at?: string | null;
  last_inbound_at?: string | null;
  last_inbound_text?: string | null;
  last_inbound_intent?: string | null;
  launch_opened_at?: string | null;
  ios_clicked_at?: string | null;
  android_clicked_at?: string | null;
  launch_paid_at?: string | null;
  community_access_code?: string | null;
  code_redeemed_at?: string | null;
  card_saved_at?: string | null;
  email_notified_at?: string | null;
  email_confirmation_sent_at?: string | null;
  audience_quiz?: PresaleAudienceQuizAnswers | null;
}

interface BillingBackfillResult {
  dry_run: boolean;
  queued?: boolean;
  card_down?: number;
  already_paid?: number;
  scanned: number;
  created?: number;
  charged?: number;
  reactivated: number;
  recreated?: number;
  skipped: number;
  no_payment_method?: number;
  card_declined?: number;
  failed: number;
  expected_reactivated?: number;
  expected_charged?: number;
  expected_recreated?: number;
  launch_at?: string;
  trial_end?: number;
  note?: string;
  errors?: string[];
}

interface Audience {
  total: number;
  pending: number;
  notified: number;
  sms_configured: boolean;
  email_configured?: boolean;
  sendblue_configured?: boolean;
  sendblue_number?: string | null;
  leads: PresaleLead[];
}

interface BlastResult {
  candidates: number;
  sent: number;
  failed: number;
  dry_run: boolean;
  queued: boolean;
}

function formatPhone(raw: string | null): string {
  const v = (raw || "").trim();
  if (!v) return "—";
  // Pretty-print US/Canada (+1XXXXXXXXXX); leave other countries as-is.
  const m = v.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `+1 (${m[1]}) ${m[2]}-${m[3]}` : v;
}

/** "jacob-and-nuno" -> "Jacob And Nuno"; "2on1-presale" -> "2on1 Presale". */
function formatSource(raw: string | null): string {
  const v = (raw || "").trim();
  if (!v) return "Unknown";
  return v
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Sendblue inbound pipeline → label + badge colors. Drives the live "command
// center" view: who texted in, who got a link, who's ready/paid/needs help.
const PIPELINE_META: Record<string, { label: string; className: string }> = {
  texted_in: { label: "Texted in", className: "bg-sky-500/10 text-sky-300" },
  sent_link: { label: "Link sent", className: "bg-indigo-500/10 text-indigo-300" },
  ready: { label: "Ready", className: "bg-emerald-500/10 text-emerald-300" },
  paid: { label: "Paid", className: "bg-primary/15 text-primary" },
  needs_help: { label: "Needs help", className: "bg-amber-500/10 text-amber-300" },
};

function LeadStatusBadge({
  isPaid,
  meta,
  needsAction,
}: {
  isPaid: boolean;
  meta: { label: string; className: string } | null;
  needsAction: boolean;
}) {
  if (isPaid) {
    return (
      <span className="inline-flex shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
        Paid
      </span>
    );
  }
  if (meta) {
    return (
      <span
        className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
      >
        {meta.label}
      </span>
    );
  }
  if (needsAction) {
    return (
      <span className="inline-flex shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
        Need first text
      </span>
    );
  }
  return null;
}

function LeadContactLine({ lead }: { lead: PresaleLead }) {
  const email = lead.email?.trim();
  const quizSummary = formatPresaleAudienceQuizSummary(lead.audience_quiz);
  return (
    <p className="mt-0.5 text-xs text-text-muted">
      <span className="font-mono text-text-secondary">{formatPhone(lead.phone)}</span>
      {email ? (
        <>
          <span className="mx-1.5 text-text-muted">·</span>
          <span className="text-text-secondary">{email}</span>
        </>
      ) : (
        <span className="ml-1.5 italic text-text-muted/70">No email</span>
      )}
      {quizSummary ? (
        <>
          <span className="mx-1.5 text-text-muted">·</span>
          <span className="text-text-secondary">{quizSummary}</span>
        </>
      ) : null}
    </p>
  );
}

function formatDate(raw: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatBillingPreview(result: BillingBackfillResult): string {
  if (!result.dry_run) {
    if (result.charged != null || result.expected_charged != null) {
      const toCharge = result.expected_charged ?? result.charged ?? 0;
      const cardDown = result.card_down;
      const alreadyPaid = result.already_paid;
      if (cardDown != null && alreadyPaid != null && alreadyPaid > 0) {
        return `Queued — ${alreadyPaid} of ${cardDown} card-down already paid, charging ${toCharge} now`;
      }
      return `Queued — charging ${toCharge} people immediately`;
    }
    const launchLabel = result.launch_at ? formatDate(result.launch_at) : null;
    return launchLabel
      ? `Queued — billing on ${launchLabel}`
      : "Queued — running in background";
  }

  if (result.charged != null) {
    const cardDown = result.card_down;
    const alreadyPaid = result.already_paid ?? 0;
    if (cardDown != null) {
      const noPm = result.no_payment_method ?? 0;
      const declined = result.card_declined ?? 0;
      const parts = [
        alreadyPaid > 0
          ? `${alreadyPaid} of ${cardDown} card-down already paid`
          : `${cardDown} card-down scanned`,
        `would charge ${result.charged} now (${result.reactivated} un-cancel)`,
      ];
      if (declined > 0) {
        parts.push(`${declined} would decline at bank`);
      }
      if (noPm > 0) {
        parts.push(`${noPm} missing Stripe payment method`);
      }
      return parts.join(" — ");
    }
    return `Would charge ${result.charged} today (${result.reactivated} un-cancel)`;
  }

  const count = (result.created ?? 0) + result.reactivated;
  const launchLabel = result.launch_at ? formatDate(result.launch_at) : null;
  const trialEndLabel =
    result.trial_end != null
      ? formatDate(new Date(result.trial_end * 1000).toISOString())
      : null;
  const chargeDay =
    trialEndLabel && launchLabel && trialEndLabel !== launchLabel
      ? `${trialEndLabel} (Stripe 50h min — launch is ${launchLabel})`
      : launchLabel ?? trialEndLabel;

  return chargeDay
    ? `Would fix ${count} subs — first $100 charge on ${chargeDay}`
    : `Would fix ${count} subs`;
}

function formatRelative(raw: string | null): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(raw);
}

function firstName(name: string | null): string {
  return ((name || "").trim().split(/\s+/)[0] || "").trim();
}

type LeadFilter = "all" | "need_text" | "active" | "needs_help" | "paid";

function leadPriority(lead: PresaleLead): number {
  if (lead.launch_paid_at) return 50;
  if (lead.pipeline_status === "needs_help") return 0;
  if (!lead.texted_in_at && !lead.pipeline_status) return 1;
  if (lead.pipeline_status === "sent_link" || lead.pipeline_status === "ready") return 2;
  if (lead.texted_in_at) return 3;
  return 4;
}

function matchesFilter(lead: PresaleLead, filter: LeadFilter): boolean {
  if (filter === "all") return true;
  if (filter === "paid") return Boolean(lead.launch_paid_at);
  if (filter === "needs_help") return lead.pipeline_status === "needs_help";
  if (filter === "need_text") {
    return !lead.texted_in_at && !lead.launch_paid_at;
  }
  if (filter === "active") {
    return Boolean(lead.texted_in_at) && !lead.launch_paid_at;
  }
  return true;
}

/** GSM-7 vs UCS-2 segment estimate so the operator sees rough Twilio cost. */
function segmentEstimate(text: string): { encoding: string; segments: number } {
  const unicode = /[^\u0000-\u007F]/.test(text);
  const len = text.length;
  if (!unicode) {
    const segments = len === 0 ? 0 : len <= 160 ? 1 : Math.ceil(len / 153);
    return { encoding: "GSM-7", segments };
  }
  const segments = len === 0 ? 0 : len <= 70 ? 1 : Math.ceil(len / 67);
  return { encoding: "Unicode", segments };
}

function matchesLeadSearch(lead: PresaleLead, query: string): boolean {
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

export function TwoOnOnePresaleBlast({ mode = "admin" }: { mode?: "admin" | "coach" }) {
  const isCoach = mode === "coach";
  const [audience, setAudience] = useState<Audience | null>(null);
  const [loadingAudience, setLoadingAudience] = useState(true);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [onlyPending, setOnlyPending] = useState(true);
  const [emailOnlyPending, setEmailOnlyPending] = useState(true);
  const [emailOnlyNoCard, setEmailOnlyNoCard] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);

  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailResult, setEmailResult] = useState<BlastResult | null>(null);
  const [testEmailTo, setTestEmailTo] = useState("arjunpkulkarni@gmail.com");
  const [testEmailBusy, setTestEmailBusy] = useState(false);
  const [testEmailError, setTestEmailError] = useState<string | null>(null);
  const [testEmailOk, setTestEmailOk] = useState<string | null>(null);
  const [confirmationResult, setConfirmationResult] = useState<{
    candidates: number;
    queued?: boolean;
  } | null>(null);

  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingResult, setBillingResult] = useState<BillingBackfillResult | null>(null);

  const [confirm, setConfirm] = useState<
    | null
    | {
        title: string;
        body: string;
        confirmLabel: string;
        variant?: "default" | "danger";
        action: () => void | Promise<void>;
      }
  >(null);

  const loadAudience = useCallback(async () => {
    setLoadingAudience(true);
    try {
      if (isCoach) {
        const data = await fetch2on1LaunchLeads();
        setAudience({
          ...data,
          sms_configured: false,
        });
      } else {
        const res = await fetch(ADMIN_API, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(
            res.status === 401
              ? "Admin login required."
              : `Failed to load audience (${res.status}).`,
          );
        }
        setAudience((await res.json()) as Audience);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audience.");
    } finally {
      setLoadingAudience(false);
    }
  }, [isCoach]);

  useEffect(() => {
    void loadAudience();
  }, [loadAudience]);

  const leads = useMemo(() => audience?.leads ?? [], [audience]);

  // Distinct offers (e.g. "jacob-and-nuno") with a per-offer count for the picker.
  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lead of leads) {
      const key = (lead.source || "").trim() || "unknown";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [leads]);

  const filteredLeads = useMemo(() => {
    let rows = leads;
    if (!isCoach && sourceFilter !== "all") {
      rows = rows.filter((l) => ((l.source || "").trim() || "unknown") === sourceFilter);
    }
    return rows;
  }, [leads, sourceFilter, isCoach]);

  // Counts scoped to the chosen offer, so the stats + send target line up.
  const scoped = useMemo(() => {
    const total = filteredLeads.length;
    const notified = filteredLeads.filter((l) => l.notified_at).length;
    return { total, notified, pending: total - notified };
  }, [filteredLeads]);

  const emailScoped = useMemo(() => {
    const withEmail = filteredLeads.filter((l) => (l.email || "").includes("@"));
    const noCard = withEmail.filter((l) => !leadHasCardOnFile(l));
    const pool = emailOnlyNoCard ? noCard : withEmail;
    const notified = pool.filter((l) => l.email_notified_at).length;
    return {
      total: withEmail.length,
      noCard: noCard.length,
      pool: pool.length,
      pending: pool.length - notified,
    };
  }, [filteredLeads, emailOnlyNoCard]);

  const confirmationPending = useMemo(
    () =>
      filteredLeads.filter(
        (l) =>
          l.card_saved_at &&
          (l.email || "").includes("@") &&
          !l.email_confirmation_sent_at,
      ).length,
    [filteredLeads],
  );

  // Only pass a real source to the API. "unknown" rows have no source value,
  // so they can't be scope-sent — fall back to all (and we surface a hint).
  const sendSource =
    sourceFilter === "all" || sourceFilter === "unknown" ? undefined : sourceFilter;
  const offerLabel =
    sourceFilter === "all"
      ? "all offers"
      : formatSource(sourceFilter === "unknown" ? null : sourceFilter);

  const executeSubmit = useCallback(
    async (dryRun: boolean) => {
      setBusy(true);
      setError(null);
      setResult(null);
      try {
        const res = await fetch(ADMIN_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: message.trim(),
            only_pending: onlyPending,
            dry_run: dryRun,
            source: sendSource,
          }),
        });
        const json = (await res.json()) as BlastResult & { detail?: string };
        if (!res.ok) {
          throw new Error(json.detail || `Request failed (${res.status}).`);
        }
        setResult(json);
        if (!dryRun) void loadAudience();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [message, onlyPending, sendSource, loadAudience],
  );

  const submit = useCallback(
    (dryRun: boolean) => {
      if (dryRun) {
        void executeSubmit(true);
        return;
      }
      const target = onlyPending ? scoped.pending : scoped.total;
      setConfirm({
        title: "Send SMS",
        body: `Text ${target} signup${target === 1 ? "" : "s"} for ${offerLabel}? Sends immediately.`,
        confirmLabel: "Send",
        variant: "danger",
        action: () => executeSubmit(false),
      });
    },
    [executeSubmit, onlyPending, scoped, offerLabel],
  );

  const executeEmailSubmit = useCallback(
    async (dryRun: boolean) => {
      setEmailBusy(true);
      setEmailError(null);
      setEmailResult(null);
      try {
        const res = await fetch(EMAIL_BLAST_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: "",
            only_pending: emailOnlyPending,
            only_no_card: emailOnlyNoCard,
            dry_run: dryRun,
            source: sendSource,
          }),
        });
        const json = (await res.json()) as BlastResult & { detail?: string };
        if (!res.ok) {
          throw new Error(json.detail || `Request failed (${res.status}).`);
        }
        setEmailResult(json);
        if (!dryRun) void loadAudience();
      } catch (err) {
        setEmailError(err instanceof Error ? err.message : "Email send failed.");
      } finally {
        setEmailBusy(false);
      }
    },
    [emailOnlyPending, emailOnlyNoCard, sendSource, loadAudience],
  );

  const submitEmail = useCallback(
    (dryRun: boolean) => {
      if (dryRun) {
        void executeEmailSubmit(true);
        return;
      }
      const target = emailOnlyPending ? emailScoped.pending : emailScoped.pool;
      const segment = emailOnlyNoCard ? "no card down" : "with email";
      setConfirm({
        title: "Send emails",
        body: `Email ${target} ${segment} lead${target === 1 ? "" : "s"} for ${offerLabel}? Sends in the background.`,
        confirmLabel: "Send",
        variant: "danger",
        action: () => executeEmailSubmit(false),
      });
    },
    [executeEmailSubmit, emailOnlyPending, emailOnlyNoCard, emailScoped, offerLabel],
  );

  const sendTestEmail = useCallback(async () => {
    const to = testEmailTo.trim();
    if (!to.includes("@")) {
      setTestEmailError("Enter a valid email address.");
      return;
    }
    setTestEmailBusy(true);
    setTestEmailError(null);
    setTestEmailOk(null);
    try {
      const res = await fetch(TEST_EMAIL_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to,
          name: "Arjun",
        }),
      });
      const json = await parseApiResponse<{ ok?: boolean; to?: string; detail?: string }>(res);
      if (!res.ok) {
        throw new Error(json.detail || `Request failed (${res.status}).`);
      }
      setTestEmailOk(`Sent test email to ${json.to || to}`);
    } catch (err) {
      setTestEmailError(err instanceof Error ? err.message : "Test email failed.");
    } finally {
      setTestEmailBusy(false);
    }
  }, [testEmailTo]);

  const runConfirmationEmails = useCallback(async (dryRun: boolean) => {
    setEmailBusy(true);
    setEmailError(null);
    setConfirmationResult(null);
    try {
      const res = await fetch(
        `${CONFIRMATION_EMAIL_API}?dry_run=${dryRun ? "true" : "false"}&limit=500`,
        { method: "POST" },
      );
      const json = (await parseApiResponse<{
        candidates: number;
        queued?: boolean;
        detail?: string;
      }>(res));
      if (!res.ok) {
        throw new Error(json.detail || `Request failed (${res.status}).`);
      }
      setConfirmationResult(json);
      if (!dryRun) void loadAudience();
    } catch (err) {
      setEmailError(err instanceof Error ? err.message : "Confirmation emails failed.");
    } finally {
      setEmailBusy(false);
    }
  }, [loadAudience]);

  const requestConfirmationEmails = useCallback(() => {
    setConfirm({
      title: "Send card confirmations",
      body: `Email ${confirmationPending} card-down lead${confirmationPending === 1 ? "" : "s"} their "you're on the list" receipt. Runs in the background.`,
      confirmLabel: "Send",
      action: () => runConfirmationEmails(false),
    });
  }, [confirmationPending, runConfirmationEmails]);

  const runBillingBackfill = useCallback(async (dryRun: boolean) => {
    setBillingBusy(true);
    setBillingError(null);
    setBillingResult(null);
    try {
      const res = await fetch(
        `${BILLING_API}?dry_run=${dryRun ? "true" : "false"}&limit=500`,
        { method: "POST" },
      );
      const json = await parseApiResponse<BillingBackfillResult>(res);
      if (!res.ok) {
        throw new Error(json.detail || `Request failed (${res.status}).`);
      }
      setBillingResult(json);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : "Billing backfill failed.");
    } finally {
      setBillingBusy(false);
    }
  }, []);

  const runChargeLaunch = useCallback(async (dryRun: boolean) => {
    setBillingBusy(true);
    setBillingError(null);
    if (dryRun) setBillingResult(null);
    try {
      const res = await fetch(
        `${CHARGE_API}?dry_run=${dryRun ? "true" : "false"}&limit=500`,
        { method: "POST" },
      );
      const json = await parseApiResponse<BillingBackfillResult>(res);
      if (!res.ok) {
        throw new Error(json.detail || `Request failed (${res.status}).`);
      }
      setBillingResult(json);
      if (!dryRun) void loadAudience();
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : "Launch charge failed.");
    } finally {
      setBillingBusy(false);
    }
  }, [loadAudience]);

  const cardDownCount = useMemo(
    () =>
      filteredLeads.filter((l) => Boolean(l.card_saved_at) && !l.launch_paid_at).length,
    [filteredLeads],
  );

  const requestScheduleBilling = useCallback(() => {
    setConfirm({
      title: "Schedule billing",
      body: `Create $100/mo trialing subs for ${cardDownCount} card-down lead${cardDownCount === 1 ? "" : "s"}. Charges on launch day — runs in the background.`,
      confirmLabel: "Schedule",
      action: () => runBillingBackfill(false),
    });
  }, [cardDownCount, runBillingBackfill]);

  const requestChargeNow = useCallback(async () => {
    setBillingBusy(true);
    setBillingError(null);
    try {
      const res = await fetch(
        `${CHARGE_API}?dry_run=true&limit=500`,
        { method: "POST" },
      );
      const preview = await parseApiResponse<BillingBackfillResult>(res);
      if (!res.ok) {
        throw new Error(preview.detail || `Request failed (${res.status}).`);
      }
      setBillingResult(preview);

      const cardDown = preview.card_down ?? cardDownCount;
      const alreadyPaid = preview.already_paid ?? 0;
      const toCharge = preview.charged ?? 0;

      setConfirm({
        title: "Charge $100 now",
        body:
          alreadyPaid > 0
            ? `Of ${cardDown} card-down: ${alreadyPaid} already paid in Stripe, charge ${toCharge} now. Clears "Cancels at trial end" subs — cannot undo.`
            : `Invoice ${toCharge} unpaid card-down lead${toCharge === 1 ? "" : "s"} immediately. Clears "Cancels at trial end" subs — cannot undo.`,
        confirmLabel: "Charge now",
        variant: "danger",
        action: () => runChargeLaunch(false),
      });
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : "Launch charge preview failed.");
    } finally {
      setBillingBusy(false);
    }
  }, [cardDownCount, runChargeLaunch]);

  const canSubmit = !busy && message.trim().length > 0;
  const seg = segmentEstimate(message);

  const needTextCount = filteredLeads.filter(
    (l) => !l.texted_in_at && !l.launch_paid_at,
  ).length;
  const inConvoCount = filteredLeads.filter(
    (l) => l.texted_in_at && !l.launch_paid_at,
  ).length;
  const paidCount = filteredLeads.filter((l) => l.launch_paid_at).length;

  return (
    <section
      className={
        isCoach
          ? "space-y-6"
          : "mt-6 space-y-4 rounded-2xl border border-border bg-surface p-4 sm:p-5"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="font-display text-lg font-bold text-text-primary sm:text-xl">
          {isCoach ? "Launch command center" : "2:1 presale"}
        </h2>
        {!loadingAudience ? (
          <p className="text-sm text-text-muted">
            <span className="font-semibold text-text-primary">{scoped.total}</span> signups ·{" "}
            <span className="font-semibold text-primary">{needTextCount}</span> need text ·{" "}
            {inConvoCount} active · {paidCount} paid ·{" "}
            <span className="font-semibold text-indigo-300">{cardDownCount}</span> card down
          </p>
        ) : (
          <p className="text-sm text-text-muted">Loading…</p>
        )}
      </div>

      {!isCoach ? (
        <div className="rounded-xl border border-border bg-surface-muted/30 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-text-secondary">Billing</span>
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={() => void runBillingBackfill(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
            >
              {billingBusy ? "…" : "Preview schedule"}
            </button>
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={requestScheduleBilling}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {billingBusy ? "…" : "Schedule billing"}
            </button>
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={() => void runChargeLaunch(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40"
            >
              {billingBusy ? "…" : "Preview charge"}
            </button>
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={requestChargeNow}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {billingBusy ? "…" : "Charge now"}
            </button>
          </div>
          {billingError ? (
            <p className="mt-2 text-xs text-red-400">{billingError}</p>
          ) : billingResult ? (
            <p className="mt-2 text-xs text-text-muted">{formatBillingPreview(billingResult)}</p>
          ) : null}
        </div>
      ) : null}

      {sources.length > 1 && !isCoach ? (
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          aria-label="Offer filter"
          className="rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none"
        >
          <option value="all">All offers ({leads.length})</option>
          {sources.map(([src, count]) => (
            <option key={src} value={src}>
              {formatSource(src === "unknown" ? null : src)} ({count})
            </option>
          ))}
        </select>
      ) : null}

      {!isCoach ? (
        <div className="rounded-xl border border-border bg-surface-muted/30 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-text-secondary">Email</span>
            {!loadingAudience ? (
              <span className="text-xs text-text-muted">
                {emailScoped.total} with email · {emailScoped.noCard} no card ·{" "}
                {emailScoped.pending} unsent target · {confirmationPending} need confirmation
              </span>
            ) : null}
          </div>
          {audience && !audience.email_configured ? (
            <p className="mt-2 text-xs text-amber-300">
              Resend not configured on API — set RESEND_API_KEY.
            </p>
          ) : null}
          <p className="mt-3 rounded-xl border border-border-soft bg-surface/60 px-3 py-3 text-xs leading-relaxed text-text-secondary">
            <span className="font-semibold text-text-primary">Jacob &amp; Nuno launch template.</span>{" "}
            Branded email with founding-spots copy and a Get started button to{" "}
            <span className="text-text-primary">fitfo.app/coaching/jacob-and-nuno</span>.
            No custom body needed.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
              <input
                type="checkbox"
                checked={emailOnlyNoCard}
                onChange={(e) => setEmailOnlyNoCard(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              No card down only
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
              <input
                type="checkbox"
                checked={emailOnlyPending}
                onChange={(e) => setEmailOnlyPending(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              Unsent only
            </label>
            <button
              type="button"
              disabled={emailBusy}
              onClick={() => submitEmail(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary disabled:opacity-40"
            >
              {emailBusy ? "…" : "Preview"}
            </button>
            <button
              type="button"
              disabled={
                emailBusy ||
                (audience ? !audience.email_configured : false) ||
                emailScoped.pool === 0 ||
                (emailOnlyPending && emailScoped.pending === 0)
              }
              onClick={() => submitEmail(false)}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              {emailBusy ? "…" : "Send email"}
            </button>
            <button
              type="button"
              disabled={
                emailBusy ||
                confirmationPending === 0 ||
                (audience ? !audience.email_configured : false)
              }
              onClick={() => void runConfirmationEmails(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary disabled:opacity-40"
            >
              Preview confirmations
            </button>
            <button
              type="button"
              disabled={
                emailBusy ||
                confirmationPending === 0 ||
                (audience ? !audience.email_configured : false)
              }
              onClick={requestConfirmationEmails}
              className="rounded-lg border border-indigo-500/40 px-3 py-1.5 text-xs font-semibold text-indigo-200 disabled:opacity-40"
            >
              Send confirmations
            </button>
          </div>
          {emailError ? <p className="mt-2 text-sm text-red-400">{emailError}</p> : null}
          {emailResult ? (
            <p className="mt-2 text-sm text-text-secondary">
              {emailResult.dry_run
                ? `Preview: would email ${emailResult.candidates} people`
                : `Queued — emailing ${emailResult.candidates} people`}
            </p>
          ) : null}
          {confirmationResult ? (
            <p className="mt-2 text-xs text-text-muted">
              {confirmationResult.queued
                ? `Queued — sending ${confirmationResult.candidates} card confirmations`
                : `Preview: ${confirmationResult.candidates} card confirmations to send`}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-soft pt-4">
            <input
              type="email"
              value={testEmailTo}
              onChange={(e) => setTestEmailTo(e.target.value)}
              placeholder="you@example.com"
              className="min-w-[220px] flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary outline-none focus:border-primary/50"
            />
            <button
              type="button"
              disabled={
                testEmailBusy ||
                emailBusy ||
                (audience ? !audience.email_configured : false) ||
                !testEmailTo.trim()
              }
              onClick={() => void sendTestEmail()}
              className="rounded-lg border border-indigo-500/40 px-3 py-2 text-xs font-semibold text-indigo-200 disabled:opacity-40"
            >
              {testEmailBusy ? "…" : "Send test"}
            </button>
          </div>
          {testEmailError ? <p className="mt-2 text-sm text-red-400">{testEmailError}</p> : null}
          {testEmailOk ? <p className="mt-2 text-sm text-emerald-300">{testEmailOk}</p> : null}
        </div>
      ) : null}

      {!isCoach ? (
        <div className="rounded-xl border border-border bg-surface-muted/30 p-3 sm:p-4">
          {audience && !audience.sms_configured ? (
            <p className="mb-3 text-xs text-amber-300">Twilio not configured on API.</p>
          ) : null}
          <textarea
            id="blast-message"
            value={message}
            maxLength={MESSAGE_MAX}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            placeholder="SMS blast message…"
            className="w-full resize-none rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
              <input
                type="checkbox"
                checked={onlyPending}
                onChange={(e) => setOnlyPending(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              Unsent only
            </label>
            <span className="text-xs text-text-muted">
              {message.length}/{MESSAGE_MAX} · ~{seg.segments} SMS
            </span>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => submit(true)}
              className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary disabled:opacity-40"
            >
              {busy ? "…" : "Preview"}
            </button>
            <button
              type="button"
              disabled={!canSubmit || (audience ? !audience.sms_configured : false)}
              onClick={() => submit(false)}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
            >
              {busy ? "…" : "Send SMS"}
            </button>
          </div>
          {error ? <p className="mt-2 text-sm text-red-400">{error}</p> : null}
          {result ? (
            <p className="mt-2 text-sm text-text-secondary">
              {result.dry_run
                ? `Preview: would text ${result.candidates} people`
                : `Queued — texting ${result.candidates} people`}
            </p>
          ) : null}
        </div>
      ) : null}

      {!isCoach ? (
        <div className="rounded-xl border border-border bg-surface-muted/30 p-3 sm:p-4">
          <PresaleLeadsTable
            leads={filteredLeads}
            scoped={sourceFilter !== "all"}
            loading={loadingAudience}
            onRefresh={loadAudience}
            compactHeader={isCoach}
            collapsible={false}
            minimalCards={!isCoach}
            isCoach={isCoach}
          />
        </div>
      ) : (
        <PresaleLeadsTable
          leads={filteredLeads}
          scoped={sourceFilter !== "all"}
          loading={loadingAudience}
          onRefresh={loadAudience}
          compactHeader={isCoach}
          collapsible={false}
          minimalCards={!isCoach}
          isCoach={isCoach}
        />
      )}

      <AdminConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        confirmLabel={confirm?.confirmLabel ?? "Confirm"}
        variant={confirm?.variant ?? "default"}
        busy={busy || billingBusy || emailBusy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          const action = confirm.action;
          setConfirm(null);
          void action();
        }}
      >
        {confirm?.body}
      </AdminConfirmModal>
    </section>
  );
}

function PresaleLeadsTable({
  leads,
  scoped,
  loading,
  onRefresh,
  compactHeader = false,
  collapsible = false,
  minimalCards = false,
  isCoach = false,
}: {
  leads: PresaleLead[];
  scoped: boolean;
  loading: boolean;
  onRefresh: () => void;
  compactHeader?: boolean;
  collapsible?: boolean;
  minimalCards?: boolean;
  isCoach?: boolean;
}) {
  const [filter, setFilter] = useState<LeadFilter>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(!collapsible);

  const counts = useMemo(() => {
    let needText = 0;
    let active = 0;
    let needsHelp = 0;
    let paid = 0;
    for (const lead of leads) {
      if (lead.launch_paid_at) paid += 1;
      if (lead.pipeline_status === "needs_help") needsHelp += 1;
      if (!lead.texted_in_at && !lead.launch_paid_at) needText += 1;
      if (lead.texted_in_at && !lead.launch_paid_at) active += 1;
    }
    return { needText, active, needsHelp, paid, all: leads.length };
  }, [leads]);

  const visibleLeads = useMemo(() => {
    const q = search.trim();
    return leads
      .filter((l) => matchesLeadSearch(l, q))
      .filter((l) => matchesFilter(l, filter))
      .sort((a, b) => {
        const p = leadPriority(a) - leadPriority(b);
        if (p !== 0) return p;
        return (
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        );
      });
  }, [leads, filter, search]);

  const filters: { id: LeadFilter; label: string; count: number; accent?: boolean }[] = [
    { id: "all", label: "All", count: counts.all },
    { id: "need_text", label: "Need first text", count: counts.needText, accent: counts.needText > 0 },
    { id: "active", label: "In conversation", count: counts.active },
    { id: "needs_help", label: "Needs help", count: counts.needsHelp, accent: counts.needsHelp > 0 },
    { id: "paid", label: "Paid", count: counts.paid },
  ];

  return (
    <div className={compactHeader ? "mt-2" : collapsible ? "" : "mt-6 border-t border-border-soft pt-5"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="font-display text-sm font-semibold text-text-primary"
          >
            Leads ({counts.all}) {expanded ? "▾" : "▸"}
          </button>
        ) : !compactHeader ? (
          <h3 className="font-display text-sm font-semibold text-text-primary">
            Leads ({counts.all})
          </h3>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="text-xs text-text-muted hover:text-text-primary disabled:opacity-40"
        >
          {loading ? "…" : "Refresh"}
        </button>
      </div>

      {expanded ? (
        <>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {filters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
                    filter === f.id
                      ? "bg-primary/15 text-primary"
                      : f.accent
                        ? "text-amber-300 hover:bg-amber-500/10"
                        : "text-text-muted hover:text-text-secondary"
                  }`}
                >
                  {f.label} {f.count}
                </button>
              ))}
            </div>
            <div className="flex w-full items-center gap-2 rounded-lg border border-border-soft bg-surface-muted px-2.5 py-1.5 sm:max-w-xs">
              <Search size={14} className="shrink-0 text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search…"
                className="w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
              />
            </div>
          </div>

          {loading && leads.length === 0 ? (
            <div className="mt-4 space-y-2">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-12 animate-pulse rounded-lg border border-border bg-surface-muted/40"
                />
              ))}
            </div>
          ) : visibleLeads.length === 0 ? (
            <p className="mt-4 text-center text-sm text-text-muted">
              {search.trim()
                ? "No matches."
                : filter === "all"
                  ? scoped
                    ? "No signups for this offer."
                    : "No signups yet."
                  : "Empty."}
            </p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {visibleLeads.map((lead) => (
                <LeadCard key={lead.id} lead={lead} minimal={minimalCards} isCoach={isCoach} />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}

function LeadCard({
  lead,
  minimal = false,
  isCoach = false,
}: {
  lead: PresaleLead;
  minimal?: boolean;
  isCoach?: boolean;
}) {
  const name = lead.name?.trim() || "Unknown";
  const first = firstName(lead.name) || "lead";
  const coach = coachForLead(lead.phone, lead.name).toLowerCase();
  const pipeline = (lead.pipeline_status || "").trim();
  const meta = pipeline ? PIPELINE_META[pipeline] : null;
  const intent = (lead.last_inbound_intent || "").trim();
  const preview = (lead.last_inbound_text || "").trim();
  const needsAction =
    !lead.texted_in_at && !lead.launch_paid_at && pipeline !== "needs_help";
  const isPaid = Boolean(lead.launch_paid_at);

  if (minimal) {
    return (
      <li
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-sm ${
          needsAction ? "border-amber-500/25 bg-amber-500/5" : "border-border-soft"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-text-primary">{name}</span>
            <LeadStatusBadge isPaid={isPaid} meta={meta} needsAction={needsAction} />
          </div>
          <LeadContactLine lead={lead} />
        </div>
        <TextLeadButton
          leadId={lead.id}
          phone={lead.phone}
          name={lead.name}
          accessCode={lead.community_access_code}
          hasCardOnFile={leadHasCardOnFile(lead)}
          auth={isCoach ? "coach" : "admin"}
          prominent={needsAction}
          compact
        />
      </li>
    );
  }

  return (
    <li
      className={`rounded-2xl border px-4 py-3.5 transition-colors sm:px-5 ${
        pipeline === "needs_help"
          ? "border-amber-500/40 bg-amber-500/6"
          : needsAction
            ? "border-primary/25 bg-primary/4"
            : "border-border bg-surface/40 hover:bg-surface-muted/30"
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <LeadAvatar name={name} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-base font-semibold text-text-primary">{name}</p>
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
                  {coach}
                </span>
                {meta ? (
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                  >
                    {meta.label}
                  </span>
                ) : needsAction ? (
                  <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                    Need first text
                  </span>
                ) : null}
                {isPaid ? (
                  <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Paid
                  </span>
                ) : null}
              </div>
              <LeadContactLine lead={lead} />
              <p className="mt-0.5 font-sans text-xs text-text-muted">
                joined {formatRelative(lead.created_at) || formatDate(lead.created_at)}
              </p>
            </div>
          </div>

          <LeadProgress lead={lead} />

          {preview ? (
            <p
              className="mt-2.5 max-w-xl truncate rounded-xl bg-surface-muted/80 px-3 py-2 text-xs text-text-secondary"
              title={preview}
            >
              <span className="font-semibold text-text-muted">them: </span>
              {preview}
              {intent ? (
                <span className="ml-2 rounded bg-surface px-1.5 py-0.5 text-[10px] text-text-muted">
                  {intent.replace(/_/g, " ")}
                </span>
              ) : null}
            </p>
          ) : null}

          <LaunchFunnelStrip lead={lead} />
        </div>

        <div className="flex shrink-0 flex-col items-stretch gap-2 sm:items-end">
          <TextLeadButton
            leadId={lead.id}
            phone={lead.phone}
            name={lead.name}
            accessCode={lead.community_access_code}
            hasCardOnFile={leadHasCardOnFile(lead)}
            auth={isCoach ? "coach" : "admin"}
            prominent={needsAction}
          />
          {lead.notified_at ? (
            <span className="text-center text-[10px] text-text-muted sm:text-right">
              blast sent {formatRelative(lead.notified_at)}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function LeadAvatar({ name }: { name: string }) {
  const initial = (name.trim()[0] || "?").toUpperCase();
  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary"
      aria-hidden
    >
      {initial}
    </div>
  );
}

function LeadProgress({ lead }: { lead: PresaleLead }) {
  const steps = [
    { key: "signed", label: "Signed up", done: true },
    { key: "texted", label: "Texted FITFO", done: Boolean(lead.texted_in_at) },
    {
      key: "link",
      label: "Link sent",
      done: Boolean(
        lead.pipeline_status === "sent_link" ||
          lead.pipeline_status === "ready" ||
          lead.pipeline_status === "paid",
      ),
    },
    {
      key: "paid",
      label: "Paid",
      done: Boolean(lead.launch_paid_at),
    },
  ] as const;

  // sendblue_replied_at may not be on interface - check pipeline instead
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div className="mt-3">
      <div className="flex items-center gap-1">
        {steps.map((step, i) => (
          <div key={step.key} className="flex flex-1 items-center gap-1">
            <div
              className={`h-1.5 flex-1 rounded-full ${
                step.done ? "bg-primary" : "bg-surface-muted"
              }`}
              title={step.label}
            />
            {i < steps.length - 1 ? null : null}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-text-muted">
        <span>{steps.find((s) => !s.done)?.label ?? "Complete"}</span>
        <span>
          {doneCount}/{steps.length}
        </span>
      </div>
    </div>
  );
}

function LaunchFunnelStrip({ lead }: { lead: PresaleLead }) {
  const steps = [
    { label: "Opened", done: Boolean(lead.launch_opened_at) },
    { label: "App", done: Boolean(lead.ios_clicked_at || lead.android_clicked_at) },
    { label: "Paid", done: Boolean(lead.launch_paid_at) },
    { label: "Redeemed", done: Boolean(lead.code_redeemed_at) },
  ];
  if (!steps.some((s) => s.done) && !lead.community_access_code) return null;

  const code = (lead.community_access_code || "").trim();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        Launch
      </span>
      {steps.map((s) => (
        <span
          key={s.label}
          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
            s.done ? "bg-primary/15 text-primary" : "bg-surface-muted text-text-muted/60"
          }`}
        >
          {s.done ? "✓ " : ""}
          {s.label}
        </span>
      ))}
      {code ? (
        <span className="font-mono text-[10px] text-text-muted" title="Access code">
          {code}
        </span>
      ) : null}
    </div>
  );
}

function TextLeadButton({
  leadId,
  phone,
  name,
  accessCode,
  hasCardOnFile = false,
  auth = "admin",
  prominent = false,
  compact = false,
}: {
  leadId: string;
  phone: string | null;
  name: string | null;
  accessCode?: string | null;
  hasCardOnFile?: boolean;
  auth?: "admin" | "coach";
  prominent?: boolean;
  compact?: boolean;
}) {
  const canText = canLaunchSms(phone);
  const first = firstName(name) || "lead";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canText) {
    return <span className="text-xs text-text-muted">No phone</span>;
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          void openLaunchLeadSms({
            phone,
            name,
            leadId,
            hasCardOnFile,
            auth,
            adminChannel: auth === "coach" ? "notifications" : "business",
            onError: (message) => setError(message),
          }).finally(() => setBusy(false));
        }}
        className={`inline-flex items-center justify-center rounded-lg font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 ${
          compact
            ? `px-2.5 py-1 text-xs ${prominent ? "bg-primary text-black" : "border border-border-soft text-text-secondary"}`
            : `gap-1.5 rounded-full px-4 py-2 text-xs ${
                prominent
                  ? "bg-primary text-white shadow-sm shadow-primary/20"
                  : "border border-border-soft bg-surface-muted text-text-primary hover:border-primary/40"
              }`
        }`}
        title={`Open Messages to ${name?.trim() || phone} with access code prefilled`}
      >
        {busy ? "…" : `Text ${first}`}
      </button>
      {error ? <span className="max-w-[160px] text-right text-[10px] text-red-300">{error}</span> : null}
    </div>
  );
}
