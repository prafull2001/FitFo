"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

const API = "/api/admin/notifications/2on1-presale";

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

export function TwoOnOnePresaleBlast() {
  const [audience, setAudience] = useState<Audience | null>(null);
  const [loadingAudience, setLoadingAudience] = useState(true);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [onlyPending, setOnlyPending] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);

  const loadAudience = useCallback(async () => {
    setLoadingAudience(true);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(
          res.status === 401
            ? "Admin login required."
            : `Failed to load audience (${res.status}).`,
        );
      }
      setAudience((await res.json()) as Audience);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audience.");
    } finally {
      setLoadingAudience(false);
    }
  }, []);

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
    if (sourceFilter === "all") return leads;
    return leads.filter((l) => ((l.source || "").trim() || "unknown") === sourceFilter);
  }, [leads, sourceFilter]);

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
        const res = await fetch(API, {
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

  return (
    <section className="mt-10 rounded-2xl border border-border bg-surface/60 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
            Twilio SMS
          </p>
          <h2
            className="mt-1 text-2xl font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            2:1 Coaching presale blast
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-text-secondary">
            Text the 2:1 presale list that the program is live in the FitFo app.
            Sends via Twilio. Preview never delivers.
          </p>
        </div>

        <div className="flex gap-3">
          <AudienceStat label="Signups" value={scoped.total} loading={loadingAudience} />
          <AudienceStat label="Not texted" value={scoped.pending} loading={loadingAudience} highlight />
          <AudienceStat label="Texted" value={scoped.notified} loading={loadingAudience} />
        </div>
      </div>

      {sources.length > 1 ? (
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

      {audience && !audience.sms_configured ? (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          Twilio SMS isn&apos;t configured yet. Set{" "}
          <code className="font-mono text-xs">TWILIO_MESSAGING_SERVICE_SID</code> or{" "}
          <code className="font-mono text-xs">TWILIO_SMS_FROM</code> on the API to enable sending.
        </div>
      ) : null}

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

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      ) : null}

      {result ? (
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
      />
    </section>
  );
}

function PresaleLeadsTable({
  leads,
  scoped,
  loading,
  onRefresh,
}: {
  leads: PresaleLead[];
  scoped: boolean;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-text-primary">
          {scoped ? "Signups for this offer" : "Signups"}
          {leads.length ? ` (${leads.length.toLocaleString()})` : ""}
        </h3>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="rounded-full border border-border-soft bg-surface-muted px-3 py-1.5 text-xs font-semibold text-text-secondary transition-colors hover:border-primary/40 disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {loading && leads.length === 0 ? (
        <p className="mt-4 text-sm text-text-muted">Loading signups…</p>
      ) : leads.length === 0 ? (
        <p className="mt-4 text-sm text-text-muted">
          {scoped ? "No signups for this offer." : "No signups yet."}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-muted/60 text-[11px] uppercase tracking-wide text-text-muted">
                <th className="px-4 py-2.5 font-semibold">Name</th>
                <th className="px-4 py-2.5 font-semibold">Phone</th>
                <th className="px-4 py-2.5 font-semibold">Joined</th>
                <th className="px-4 py-2.5 font-semibold">Source</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold">Pipeline</th>
                <th className="px-4 py-2.5 font-semibold">Launch funnel</th>
                <th className="px-4 py-2.5 font-semibold">Opt-in text</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((lead) => (
                <tr
                  key={lead.id}
                  className="border-b border-border/60 last:border-0 hover:bg-surface-muted/40"
                >
                  <td className="px-4 py-2.5 font-medium text-text-primary">
                    {lead.name?.trim() || "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-text-secondary">
                    {formatPhone(lead.phone)}
                  </td>
                  <td className="px-4 py-2.5 text-text-secondary">
                    {formatDate(lead.created_at)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="inline-flex items-center rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-text-secondary">
                      {formatSource(lead.source)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {lead.notified_at ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                        Texted
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-xs font-semibold text-text-muted">
                        Not texted
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <PipelineCell lead={lead} />
                  </td>
                  <td className="px-4 py-2.5">
                    <LaunchFunnelCell lead={lead} />
                  </td>
                  <td className="px-4 py-2.5">
                    <TextLeadButton phone={lead.phone} name={lead.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LaunchFunnelCell({ lead }: { lead: PresaleLead }) {
  // Tracked-link funnel: opened -> iOS/Android -> paid, then the community code.
  const steps: { label: string; done: boolean }[] = [
    { label: "Opened", done: Boolean(lead.launch_opened_at) },
    { label: "iOS", done: Boolean(lead.ios_clicked_at) },
    { label: "Android", done: Boolean(lead.android_clicked_at) },
    { label: "Paid", done: Boolean(lead.launch_paid_at) },
  ];
  const anyActivity = steps.some((s) => s.done) || Boolean(lead.community_access_code);
  if (!anyActivity) {
    return <span className="text-xs text-text-muted">—</span>;
  }
  const code = (lead.community_access_code || "").trim();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap gap-1">
        {steps.map((s) => (
          <span
            key={s.label}
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
              s.done
                ? "bg-primary/15 text-primary"
                : "bg-surface-muted text-text-muted"
            }`}
          >
            {s.done ? "✓ " : ""}
            {s.label}
          </span>
        ))}
      </div>
      {code ? (
        <span
          className="font-mono text-[11px] text-text-secondary"
          title={lead.code_redeemed_at ? "Redeemed" : "Issued, not redeemed"}
        >
          {code}
          {lead.code_redeemed_at ? " ·redeemed" : ""}
        </span>
      ) : null}
    </div>
  );
}

function PipelineCell({ lead }: { lead: PresaleLead }) {
  const status = (lead.pipeline_status || "").trim();
  const meta = status ? PIPELINE_META[status] : undefined;
  const intent = (lead.last_inbound_intent || "").trim();
  if (!meta && !intent) {
    return <span className="text-xs text-text-muted">—</span>;
  }
  const preview = (lead.last_inbound_text || "").trim();
  return (
    <div className="flex flex-col gap-1">
      {meta ? (
        <span
          className={`inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs font-semibold ${meta.className}`}
        >
          {meta.label}
        </span>
      ) : null}
      {intent ? (
        <span className="inline-flex w-fit items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-text-secondary">
          {intent.replace(/_/g, " ")}
        </span>
      ) : null}
      {preview ? (
        <span
          className="max-w-[200px] truncate text-[11px] text-text-muted"
          title={preview}
        >
          &ldquo;{preview}&rdquo;
        </span>
      ) : null}
    </div>
  );
}

function TextLeadButton({
  phone,
  name,
}: {
  phone: string | null;
  name: string | null;
}) {
  const href = smsHref(phone, name);
  if (!href) {
    return <span className="text-xs text-text-muted">No phone</span>;
  }
  return (
    <a
      href={href}
      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
      title={`Open Messages to ${name?.trim() || phone} with the opt-in text prefilled`}
    >
      Text {name?.trim()?.split(/\s+/)[0] || "lead"}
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
