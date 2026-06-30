"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";

import { fetch2on1LaunchLeads } from "@/lib/coachingApi";

const ADMIN_API = "/api/admin/notifications/2on1-presale";
const BILLING_API = "/api/admin/notifications/2on1-presale/backfill-billing";

const DEFAULT_MESSAGE =
  "fitfo 2:1 coaching is live 🔥 two coaches, one you. lock your founding spot: https://www.fitfo.app/app\n\nreply STOP to opt out.";

const MESSAGE_MAX = 1200;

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

/** Personalized opt-in text we drop into Messages for a single lead. */
function optInMessage(phone: string | null, name: string | null): string {
  const first = ((name || "").trim().split(/\s+/)[0] || "").trim().toLowerCase();
  const coach = coachForLead(phone, name).toLowerCase();
  const opener = first ? `yo ${first} its ${coach}` : `yo its ${coach}`;
  return (
    `${opener}. you reserved a spot for our launch - we're setting up the first group now. ` +
    `text FITFO to ${SENDBLUE_NUMBER_DISPLAY} when you're ready and we'll get you in.`
  );
}

/**
 * Build an `sms:` link that opens Messages addressed to the lead with the
 * opt-in body prefilled. The `?&body=` form works on both macOS and iOS.
 */
function smsHref(phone: string | null, name: string | null): string | null {
  const to = (phone || "").replace(/[^\d+]/g, "");
  if (to.replace(/\D/g, "").length < 7) return null;
  return `sms:${to}?&body=${encodeURIComponent(optInMessage(phone, name))}`;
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
}

interface BillingBackfillResult {
  dry_run: boolean;
  queued?: boolean;
  scanned: number;
  created: number;
  reactivated: number;
  skipped: number;
  failed: number;
  expected_created?: number;
  expected_reactivated?: number;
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
  const [sourceFilter, setSourceFilter] = useState("all");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);

  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingResult, setBillingResult] = useState<BillingBackfillResult | null>(null);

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

  // Only pass a real source to the API. "unknown" rows have no source value,
  // so they can't be scope-sent — fall back to all (and we surface a hint).
  const sendSource =
    sourceFilter === "all" || sourceFilter === "unknown" ? undefined : sourceFilter;
  const offerLabel =
    sourceFilter === "all"
      ? "all offers"
      : formatSource(sourceFilter === "unknown" ? null : sourceFilter);

  const submit = useCallback(
    async (dryRun: boolean) => {
      if (!dryRun) {
        const target = onlyPending ? scoped.pending : scoped.total;
        const ok = window.confirm(
          `Send this SMS to ${target} signup${target === 1 ? "" : "s"} for ${offerLabel} now? This delivers immediately and cannot be undone.`,
        );
        if (!ok) return;
      }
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
    [message, onlyPending, scoped, offerLabel, sendSource, loadAudience],
  );

  const canSubmit = !busy && message.trim().length > 0;
  const seg = segmentEstimate(message);

  const cardDownCount = useMemo(
    () =>
      filteredLeads.filter((l) => Boolean(l.card_saved_at) && !l.launch_paid_at).length,
    [filteredLeads],
  );

  const runBillingBackfill = useCallback(
    async (dryRun: boolean) => {
      if (!dryRun) {
        const ok = window.confirm(
          `Schedule $100/mo billing for card-down leads who don't have an active trialing subscription yet?\n\n` +
            `This runs in the background on the API. Preview first if you're unsure.`,
        );
        if (!ok) return;
      }
      setBillingBusy(true);
      setBillingError(null);
      setBillingResult(null);
      try {
        const res = await fetch(
          `${BILLING_API}?dry_run=${dryRun ? "true" : "false"}&limit=500`,
          { method: "POST" },
        );
        const json = (await res.json()) as BillingBackfillResult & { detail?: string };
        if (!res.ok) {
          throw new Error(json.detail || `Request failed (${res.status}).`);
        }
        setBillingResult(json);
      } catch (err) {
        setBillingError(err instanceof Error ? err.message : "Billing backfill failed.");
      } finally {
        setBillingBusy(false);
      }
    },
    [],
  );

  const formatLaunchAt = (raw?: string) => {
    if (!raw) return "launch date";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  return (
    <section
      className={
        isCoach
          ? "space-y-6"
          : "mt-10 rounded-2xl border border-border bg-surface/60 p-5 sm:p-6"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
            {isCoach ? "Jacob & Nuno" : "Twilio SMS"}
          </p>
          <h2
            className="mt-1 text-2xl font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {isCoach ? "Launch command center" : "2:1 Coaching presale blast"}
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-text-secondary">
            {isCoach
              ? "Text each signup, track FITFO replies, and follow the launch funnel."
              : "Text the 2:1 presale list that the program is live in the FitFo app. Sends via Twilio. Preview never delivers."}
          </p>
        </div>

        <div className="flex gap-3">
          <AudienceStat label="Signups" value={scoped.total} loading={loadingAudience} />
          <AudienceStat
            label="Need first text"
            value={filteredLeads.filter((l) => !l.texted_in_at && !l.launch_paid_at).length}
            loading={loadingAudience}
            highlight
          />
          <AudienceStat
            label="In conversation"
            value={filteredLeads.filter((l) => l.texted_in_at && !l.launch_paid_at).length}
            loading={loadingAudience}
          />
          <AudienceStat
            label="Paid"
            value={filteredLeads.filter((l) => l.launch_paid_at).length}
            loading={loadingAudience}
          />
          <AudienceStat
            label="Card down"
            value={cardDownCount}
            loading={loadingAudience}
            highlight={cardDownCount > 0}
          />
        </div>
      </div>

      {!isCoach ? (
        <div className="mt-5 rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-indigo-300">
                Stripe billing
              </p>
              <h3 className="mt-1 text-lg font-bold text-text-primary">Schedule launch billing</h3>
              <p className="mt-1 max-w-2xl text-sm text-text-secondary">
                Card-down leads from before the auto-bill fix need trialing subscriptions
                recreated in Stripe. Preview counts first, then schedule — runs in the
                background (no curl).
              </p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-indigo-300">{cardDownCount}</p>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                card on file · unpaid
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={() => void runBillingBackfill(true)}
              className="rounded-full border border-border-soft bg-surface-muted px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {billingBusy ? "Working…" : "Preview billing"}
            </button>
            <button
              type="button"
              disabled={billingBusy || cardDownCount === 0}
              onClick={() => void runBillingBackfill(false)}
              className="rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {billingBusy ? "Working…" : "Schedule billing"}
            </button>
          </div>

          {cardDownCount === 0 ? (
            <p className="mt-3 text-xs text-text-muted">
              No unpaid card-down leads in this view — nothing to schedule.
            </p>
          ) : null}

          {billingError ? (
            <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
              {billingError}
            </div>
          ) : null}

          {billingResult ? (
            <div
              className={`mt-4 rounded-xl border px-4 py-4 text-sm ${
                billingResult.dry_run
                  ? "border-border bg-surface-muted/60 text-text-secondary"
                  : "border-indigo-500/30 bg-indigo-500/10 text-text-primary"
              }`}
            >
              <p className="font-semibold text-text-primary">
                {billingResult.dry_run
                  ? "Preview — no Stripe changes"
                  : "Queued ✓ — scheduling billing in the background"}
              </p>
              <ul className="mt-2 space-y-1">
                <li>
                  Scanned: <strong>{billingResult.scanned}</strong> card-down leads
                </li>
                {billingResult.dry_run ? (
                  <>
                    <li>
                      Would create subs: <strong>{billingResult.created}</strong>
                    </li>
                    <li>
                      Would reactivate subs: <strong>{billingResult.reactivated}</strong>
                    </li>
                  </>
                ) : (
                  <>
                    <li>
                      Expected new subs:{" "}
                      <strong>{billingResult.expected_created ?? billingResult.created}</strong>
                    </li>
                    <li>
                      Expected reactivations:{" "}
                      <strong>
                        {billingResult.expected_reactivated ?? billingResult.reactivated}
                      </strong>
                    </li>
                  </>
                )}
                <li>
                  Skipped: <strong>{billingResult.skipped}</strong>
                  {billingResult.failed > 0 ? (
                    <>
                      {" "}
                      · Failed: <strong className="text-red-400">{billingResult.failed}</strong>
                    </>
                  ) : null}
                </li>
                {billingResult.launch_at ? (
                  <li>Launch target: {formatLaunchAt(billingResult.launch_at)}</li>
                ) : null}
              </ul>
              {billingResult.note ? (
                <p className="mt-2 text-xs text-text-muted">{billingResult.note}</p>
              ) : null}
              {billingResult.errors && billingResult.errors.length > 0 ? (
                <ul className="mt-2 space-y-0.5 font-mono text-xs text-red-300">
                  {billingResult.errors.slice(0, 5).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {sources.length > 1 && !isCoach ? (
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Offer
          </span>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            aria-label="Offer to view and send to"
            className="rounded-full border border-border-soft bg-surface-muted px-3.5 py-1.5 text-sm font-semibold text-text-primary outline-none transition-colors hover:border-primary/40 focus:border-primary/50"
          >
            <option value="all">All offers ({leads.length})</option>
            {sources.map(([src, count]) => (
              <option key={src} value={src}>
                {formatSource(src === "unknown" ? null : src)} ({count})
              </option>
            ))}
          </select>
          <span className="text-xs text-text-muted">
            Stats &amp; sending below are scoped to this offer.
          </span>
        </div>
      ) : null}

      {sourceFilter === "unknown" ? (
        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300">
          These signups have no offer tag, so they can&apos;t be sent to on their own.
          A real send here goes to everyone. (They predate per-offer tagging.)
        </div>
      ) : null}

      {audience ? (
        <div
          className={`mt-4 rounded-xl border px-4 py-3 text-sm ${
            audience.sendblue_configured
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-border bg-surface-muted/60 text-text-secondary"
          }`}
        >
          {audience.sendblue_configured ? (
            <span>
              Sendblue inbound command center is live
              {audience.sendblue_number ? (
                <>
                  {" "}
                  on <span className="font-mono">{formatPhone(audience.sendblue_number)}</span>
                </>
              ) : null}
              . When a lead texts <strong>FITFO</strong>, they auto-get the setup
              link and their pipeline status updates below.
            </span>
          ) : (
            <span>
              Sendblue isn&apos;t configured on the API yet. Set{" "}
              <code className="font-mono text-xs">SENDBLUE_API_KEY</code>,{" "}
              <code className="font-mono text-xs">SENDBLUE_API_SECRET</code>, and{" "}
              <code className="font-mono text-xs">SENDBLUE_NUMBER</code>, then point
              Sendblue&apos;s receive webhook at{" "}
              <code className="font-mono text-xs">/webhooks/sendblue</code>.
            </span>
          )}
        </div>
      ) : null}

      {audience && !audience.sms_configured && !isCoach ? (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          Twilio SMS isn&apos;t configured yet. Set{" "}
          <code className="font-mono text-xs">TWILIO_MESSAGING_SERVICE_SID</code> or{" "}
          <code className="font-mono text-xs">TWILIO_SMS_FROM</code> on the API to enable sending.
        </div>
      ) : null}

      {!isCoach ? (
        <>
          <div className="mt-5">
            <div className="flex items-baseline justify-between">
              <label htmlFor="blast-message" className="block text-sm font-semibold text-text-primary">
                Message
              </label>
              <span className="text-xs text-text-muted">
                {message.length}/{MESSAGE_MAX} · ~{seg.segments} SMS ({seg.encoding})
              </span>
            </div>
            <textarea
              id="blast-message"
              value={message}
              maxLength={MESSAGE_MAX}
              onChange={(e) => setMessage(e.target.value)}
              rows={5}
              className="mt-2 w-full resize-none rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
            />
            <p className="mt-1.5 text-xs text-text-muted">
              Tip: use <code className="font-mono">{"{name}"}</code> to insert each
              person&apos;s first name. Keep an opt-out line (e.g. &ldquo;Reply STOP&rdquo;) for compliance.
            </p>
          </div>

          <label className="mt-4 flex w-fit cursor-pointer items-center gap-2.5 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={onlyPending}
              onChange={(e) => setOnlyPending(e.target.checked)}
              className="h-4 w-4 accent-primary"
            />
            Only people not texted yet
          </label>

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => submit(true)}
              className="rounded-full border border-border-soft bg-surface-muted px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Working…" : "Preview audience"}
            </button>
            <button
              type="button"
              disabled={!canSubmit || (audience ? !audience.sms_configured : false)}
              onClick={() => submit(false)}
              className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Working…" : "Send SMS now"}
            </button>
          </div>
        </>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      ) : null}

      {result && !isCoach ? (
        <div
          className={`mt-4 rounded-xl border px-4 py-4 text-sm ${
            result.dry_run
              ? "border-border bg-surface-muted/60 text-text-secondary"
              : "border-primary/30 bg-primary/10 text-text-primary"
          }`}
        >
          <p className="font-semibold text-text-primary">
            {result.dry_run
              ? "Preview — nothing was sent"
              : "Queued ✓ — texting in the background"}
          </p>
          <ul className="mt-2 space-y-1">
            <li>
              {result.dry_run ? "Would text" : "Texting"}:{" "}
              <strong>{result.candidates.toLocaleString()}</strong> signups
            </li>
            {!result.dry_run ? (
              <li className="text-text-muted">
                Delivery runs server-side; refresh to see the texted count update.
                Check API logs for per-message failures.
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <PresaleLeadsTable
        leads={filteredLeads}
        scoped={sourceFilter !== "all"}
        loading={loadingAudience}
        onRefresh={loadAudience}
        compactHeader={isCoach}
      />
    </section>
  );
}

function PresaleLeadsTable({
  leads,
  scoped,
  loading,
  onRefresh,
  compactHeader = false,
}: {
  leads: PresaleLead[];
  scoped: boolean;
  loading: boolean;
  onRefresh: () => void;
  compactHeader?: boolean;
}) {
  const [filter, setFilter] = useState<LeadFilter>("all");
  const [search, setSearch] = useState("");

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
    <div className={compactHeader ? "mt-2" : "mt-8"}>
      {!compactHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3
              className="text-lg font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Launch command center
            </h3>
            <p className="mt-0.5 text-xs text-text-muted">
              {scoped ? "Signups for this offer" : "All signups"} · text each lead, then they reply FITFO
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded-full border border-border-soft bg-surface-muted px-3.5 py-1.5 text-xs font-semibold text-text-secondary transition-colors hover:border-primary/40 disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="rounded-full border border-border-soft bg-surface-muted px-3.5 py-1.5 text-xs font-semibold text-text-secondary transition-colors hover:border-primary/40 disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                filter === f.id
                  ? "border-primary/50 bg-primary/15 text-primary"
                  : f.accent
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:border-amber-500/60"
                    : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
              }`}
            >
              {f.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  filter === f.id ? "bg-primary/20" : "bg-surface/80 text-text-muted"
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>
        <div className="flex w-full items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 sm:max-w-xs">
          <Search size={15} className="shrink-0 text-text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, message…"
            className="w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
          />
        </div>
      </div>

      {loading && leads.length === 0 ? (
        <div className="mt-6 space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-2xl border border-border bg-surface-muted/40"
            />
          ))}
        </div>
      ) : visibleLeads.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
          {search.trim()
            ? "No leads match your search."
            : filter === "all"
              ? scoped
                ? "No signups for this offer yet."
                : "No signups yet."
              : "No leads in this bucket."}
        </p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {visibleLeads.map((lead) => (
            <LeadCard key={lead.id} lead={lead} />
          ))}
        </ul>
      )}
    </div>
  );
}

function LeadCard({ lead }: { lead: PresaleLead }) {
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
                  <span className="inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                    Needs first text
                  </span>
                ) : null}
                {isPaid ? (
                  <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Paid
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 font-mono text-xs text-text-secondary">
                {formatPhone(lead.phone)}
                <span className="mx-2 text-text-muted">·</span>
                <span className="font-sans text-text-muted">
                  joined {formatRelative(lead.created_at) || formatDate(lead.created_at)}
                </span>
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
          <TextLeadButton phone={lead.phone} name={lead.name} prominent={needsAction} />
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
  phone,
  name,
  prominent = false,
}: {
  phone: string | null;
  name: string | null;
  prominent?: boolean;
}) {
  const href = smsHref(phone, name);
  const first = firstName(name) || "lead";
  if (!href) {
    return <span className="text-xs text-text-muted">No phone</span>;
  }
  return (
    <a
      href={href}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 ${
        prominent
          ? "bg-primary text-white shadow-sm shadow-primary/20"
          : "border border-border-soft bg-surface-muted text-text-primary hover:border-primary/40"
      }`}
      title={`Open Messages to ${name?.trim() || phone} with the opt-in text prefilled`}
    >
      Text {first}
    </a>
  );
}

function AudienceStat({
  label,
  value,
  loading,
  highlight,
}: {
  label: string;
  value?: number;
  loading: boolean;
  highlight?: boolean;
}) {
  return (
    <div
      className={`min-w-20 rounded-xl border px-3 py-2 text-center ${
        highlight ? "border-primary/30 bg-primary/10" : "border-border-soft bg-surface-muted"
      }`}
    >
      <p
        className={`text-xl font-bold ${highlight ? "text-primary" : "text-text-primary"}`}
        style={{ fontFamily: "var(--font-display)" }}
      >
        {loading ? "…" : (value ?? 0).toLocaleString()}
      </p>
      <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-text-muted">
        {label}
      </p>
    </div>
  );
}
