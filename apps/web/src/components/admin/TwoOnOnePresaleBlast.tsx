"use client";

import { useCallback, useEffect, useState } from "react";

const API = "/api/admin/notifications/2on1-presale";

const DEFAULT_MESSAGE =
  "FitFo 2:1 Coaching is LIVE 🔥 Two coaches, one you. Claim your founding spot in the app: https://www.fitfo.app/app\n\nReply STOP to opt out.";

const MESSAGE_MAX = 1200;

interface PresaleLead {
  id: string;
  name: string | null;
  phone: string | null;
  source: string | null;
  notified_at: string | null;
  created_at: string | null;
}

interface Audience {
  total: number;
  pending: number;
  notified: number;
  sms_configured: boolean;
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

  const submit = useCallback(
    async (dryRun: boolean) => {
      if (!dryRun) {
        const target = onlyPending ? audience?.pending : audience?.total;
        const ok = window.confirm(
          `Send this SMS to ${target ?? "the"} 2:1 presale signups now? This delivers immediately and cannot be undone.`,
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
    [message, onlyPending, audience, loadAudience],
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
            Text everyone who joined the 2:1 presale that the program is live in
            the FitFo app. Sends via Twilio. Preview never delivers.
          </p>
        </div>

        <div className="flex gap-3">
          <AudienceStat label="Signups" value={audience?.total} loading={loadingAudience} />
          <AudienceStat label="Not texted" value={audience?.pending} loading={loadingAudience} highlight />
          <AudienceStat label="Texted" value={audience?.notified} loading={loadingAudience} />
        </div>
      </div>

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
        leads={audience?.leads ?? []}
        loading={loadingAudience}
        onRefresh={loadAudience}
      />
    </section>
  );
}

function PresaleLeadsTable({
  leads,
  loading,
  onRefresh,
}: {
  leads: PresaleLead[];
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="mt-8">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-text-primary">
          Signups{leads.length ? ` (${leads.length.toLocaleString()})` : ""}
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
        <p className="mt-4 text-sm text-text-muted">No signups yet.</p>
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
                  <td className="px-4 py-2.5 text-text-muted">{lead.source || "—"}</td>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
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
