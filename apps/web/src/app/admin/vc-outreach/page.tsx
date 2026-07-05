"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";

const API = "/api/admin/vc-outreach";

interface OutreachStatus {
  total_contacts: number;
  sent_count: number;
  pending_count: number;
  resend_configured: boolean;
  defaults: {
    arr_usd: number;
    accounts: number;
    weeks_live: number;
    meeting_url: string;
    reply_to: string;
  };
  preview: {
    subject: string;
    html: string;
    text: string;
  };
}

interface BlastResult {
  candidates: number;
  sent: number;
  failed: number;
  skipped: number;
  dry_run: boolean;
  queued?: boolean;
}

function formatUsd(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `$${Math.round(amount / 1_000)}k`;
  return `$${amount.toLocaleString()}`;
}

export default function AdminVcOutreachPage() {
  const [status, setStatus] = useState<OutreachStatus | null>(null);
  const [arrUsd, setArrUsd] = useState(100_000);
  const [accounts, setAccounts] = useState(15_000);
  const [weeksLive, setWeeksLive] = useState(6);
  const [meetingUrl, setMeetingUrl] = useState("mailto:arjun@fitfo.app?subject=FitFo%20%E2%80%94%2020%20min%20intro");
  const [replyTo, setReplyTo] = useState("arjun@fitfo.app");
  const [testEmail, setTestEmail] = useState("");
  const [limit, setLimit] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);

  const load = useCallback(async (withPreviewMetrics = false) => {
    if (!withPreviewMetrics) {
      setLoading(true);
    }
    setError(null);
    try {
      const qs = withPreviewMetrics
        ? `?${new URLSearchParams({
            arr_usd: String(arrUsd),
            accounts: String(accounts),
            weeks_live: String(weeksLive),
            meeting_url: meetingUrl.trim(),
            reply_to: replyTo.trim(),
          }).toString()}`
        : "";
      const res = await fetch(`${API}${qs}`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(res.status === 401 ? "Admin login required." : `Load failed (${res.status})`);
      }
      const json = (await res.json()) as OutreachStatus;
      if (withPreviewMetrics) {
        setStatus((prev) => (prev ? { ...prev, preview: json.preview } : json));
      } else {
        setStatus(json);
        setArrUsd(json.defaults.arr_usd);
        setAccounts(json.defaults.accounts);
        setWeeksLive(json.defaults.weeks_live);
        setMeetingUrl(json.defaults.meeting_url);
        setReplyTo(json.defaults.reply_to);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load.");
    } finally {
      if (!withPreviewMetrics) {
        setLoading(false);
      }
    }
  }, [accounts, arrUsd, meetingUrl, replyTo, weeksLive]);

  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load stats once on mount
  }, []);

  const payload = useMemo(
    () => ({
      arr_usd: arrUsd,
      accounts,
      weeks_live: weeksLive,
      meeting_url: meetingUrl.trim(),
      reply_to: replyTo.trim(),
      limit: limit.trim() ? Number(limit) : null,
      skip_already_sent: true,
    }),
    [accounts, arrUsd, limit, meetingUrl, replyTo, weeksLive],
  );

  const post = useCallback(
    async (action: "send" | "test", dryRun?: boolean) => {
      setBusy(true);
      setError(null);
      setResult(null);
      try {
        const qs = action === "test" ? "?action=test" : "";
        const res = await fetch(`${API}${qs}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "test"
              ? { ...payload, to: testEmail.trim() }
              : { ...payload, dry_run: dryRun ?? false },
          ),
        });
        const json = (await res.json()) as BlastResult & { detail?: string; ok?: boolean };
        if (!res.ok) {
          throw new Error(json.detail || `Request failed (${res.status}).`);
        }
        if (action === "send") {
          setResult(json);
          void load(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [load, payload, testEmail],
  );

  const subjectPreview = `FitFo pre-seed — ${formatUsd(arrUsd)} ARR, 0 CAC (20 min this week?)`;

  return (
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader title="VC outreach" />

      {loading ? (
        <p className="mt-6 text-sm text-text-muted">Loading investor list…</p>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {status ? (
        <>
          <section className="mt-6 grid gap-3 sm:grid-cols-3">
            <StatCard label="Investors in list" value={String(status.total_contacts)} />
            <StatCard label="Already emailed" value={String(status.sent_count)} />
            <StatCard label="Pending send" value={String(status.pending_count)} />
          </section>

          {!status.resend_configured ? (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              Resend is not configured on the API — set <code className="text-xs">RESEND_API_KEY</code>{" "}
              (and optionally <code className="text-xs">RESEND_FROM</code>) before sending.
            </p>
          ) : null}

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Meeting request template</h2>
            <p className="mt-1 text-sm text-text-muted">
              Plain intro email to book 20-minute calls. Each investor gets their first name;
              fund name is used when available in the list (otherwise &quot;your fund&quot;).
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="ARR (USD)">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={0}
                  value={arrUsd}
                  onChange={(e) => setArrUsd(Number(e.target.value) || 0)}
                />
              </Field>
              <Field label="Accounts">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={0}
                  value={accounts}
                  onChange={(e) => setAccounts(Number(e.target.value) || 0)}
                />
              </Field>
              <Field label="Weeks since launch">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={1}
                  value={weeksLive}
                  onChange={(e) => setWeeksLive(Number(e.target.value) || 1)}
                />
              </Field>
              <Field label="Scheduling link (Calendly, Cal.com, or mailto)">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="text"
                  value={meetingUrl}
                  onChange={(e) => setMeetingUrl(e.target.value)}
                />
              </Field>
              <Field label="Reply-to">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="email"
                  value={replyTo}
                  onChange={(e) => setReplyTo(e.target.value)}
                />
              </Field>
              <Field label="Send limit (optional)">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={1}
                  max={500}
                  placeholder="All pending"
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                />
              </Field>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-text-secondary">
                Subject: <span className="text-text-primary">{subjectPreview}</span>
              </p>
              <button
                type="button"
                className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary"
                onClick={() => void load(true)}
              >
                Refresh preview
              </button>
            </div>

            <div className="mt-4 overflow-hidden rounded-xl border border-border bg-[#0a0a0a]">
              <iframe
                title="Email preview"
                className="h-[420px] w-full border-0 bg-white"
                srcDoc={status.preview.html}
              />
            </div>
          </section>

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Send</h2>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Test inbox">
                <input
                  className="w-full min-w-[240px] rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="email"
                  placeholder="you@fitfo.app"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                />
              </Field>
              <button
                type="button"
                disabled={busy || !testEmail.trim() || !status.resend_configured}
                className="h-10 shrink-0 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void post("test")}
              >
                Send test
              </button>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy}
                className="rounded-lg border border-border-soft px-4 py-2 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void post("send", true)}
              >
                Preview count (dry run)
              </button>
              <button
                type="button"
                disabled={busy || !status.resend_configured || status.pending_count === 0}
                className="rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-black disabled:opacity-40"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Send investor email to ${limit.trim() || status.pending_count} contacts? This uses Resend and cannot be undone.`,
                    )
                  ) {
                    return;
                  }
                  void post("send", false);
                }}
              >
                Send to all pending
              </button>
            </div>

            {result ? (
              <p className="mt-4 text-sm text-text-secondary">
                {result.queued
                  ? `Queued ${result.candidates} emails — sending in background via Resend.`
                  : result.dry_run
                    ? `Dry run: would send to ${result.candidates} contacts.`
                    : `Sent ${result.sent}, failed ${result.failed}.`}
              </p>
            ) : null}
          </section>
        </>
      ) : null}
    </main>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold text-text-primary">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-text-secondary">{label}</span>
      {children}
    </label>
  );
}
