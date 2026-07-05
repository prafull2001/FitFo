"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import {
  buildOutreachPreview,
  VC_OUTREACH_CC,
  VC_OUTREACH_FROM_EMAIL,
  VC_OUTREACH_TEMPLATE_VERSION,
  type OutreachMetrics,
} from "@/lib/vcOutreachEmail";

const API = "/api/admin/vc-outreach";

interface OutreachStatus {
  total_contacts: number;
  sent_count: number;
  pending_count: number;
  resend_configured: boolean;
  apollo_configured?: boolean;
  template_version?: number;
  defaults: {
    arr_usd: number;
    accounts: number;
    weeks_live: number;
    from_email: string;
    reply_to: string;
    cc: string;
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

interface ApolloImportResult {
  searched: number;
  enriched: number;
  added: number;
  skipped_existing: number;
  skipped_no_email: number;
  skipped_invalid: number;
  failed_enrich: number;
  dry_run: boolean;
  start_page: number;
  end_page: number;
  next_page: number;
  sample?: Array<{ email: string; first_name: string; fund_name: string }>;
}

export default function AdminVcOutreachPage() {
  const [status, setStatus] = useState<OutreachStatus | null>(null);
  const [arrUsd, setArrUsd] = useState(106_000);
  const [accounts, setAccounts] = useState(15_000);
  const [weeksLive, setWeeksLive] = useState(6);
  const [replyTo, setReplyTo] = useState("arjun@fitfo.app");
  const [testEmail, setTestEmail] = useState("");
  const [limit, setLimit] = useState("");
  const [apolloLimit, setApolloLimit] = useState("100");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [apolloBusy, setApolloBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);
  const [apolloResult, setApolloResult] = useState<ApolloImportResult | null>(null);

  const metrics = useMemo<OutreachMetrics>(
    () => ({
      arr_usd: arrUsd,
      accounts,
      weeks_live: weeksLive,
      reply_to: replyTo.trim() || "arjun@fitfo.app",
    }),
    [accounts, arrUsd, replyTo, weeksLive],
  );

  const preview = useMemo(() => buildOutreachPreview(metrics), [metrics]);

  const apiTemplateStale =
    status != null && status.template_version !== VC_OUTREACH_TEMPLATE_VERSION;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(res.status === 401 ? "Admin login required." : `Load failed (${res.status})`);
      }
      const json = (await res.json()) as OutreachStatus;
      setStatus(json);
      setArrUsd(json.defaults.arr_usd);
      setAccounts(json.defaults.accounts);
      setWeeksLive(json.defaults.weeks_live);
      setReplyTo(json.defaults.reply_to);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const payload = useMemo(
    () => ({
      arr_usd: arrUsd,
      accounts,
      weeks_live: weeksLive,
      reply_to: replyTo.trim(),
      limit: limit.trim() ? Number(limit) : null,
      skip_already_sent: true,
    }),
    [accounts, arrUsd, limit, replyTo, weeksLive],
  );

  const post = useCallback(
    async (action: "send" | "test", dryRun?: boolean) => {
      if (apiTemplateStale) {
        setError(
          "The API is still on an old email template. Redeploy the API before sending, or test emails will use outdated copy.",
        );
        return;
      }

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
          void load();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [apiTemplateStale, load, payload, testEmail],
  );

  const runApollo = useCallback(
    async (dryRun: boolean) => {
      setApolloBusy(true);
      setError(null);
      setApolloResult(null);
      try {
        const res = await fetch(`${API}?action=apollo`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            limit: Number(apolloLimit) || 100,
            dry_run: dryRun,
          }),
        });
        const json = (await res.json()) as ApolloImportResult & { detail?: string };
        if (!res.ok) {
          throw new Error(json.detail || `Apollo import failed (${res.status}).`);
        }
        setApolloResult(json);
        if (!dryRun) {
          void load();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Apollo import failed.");
      } finally {
        setApolloBusy(false);
      }
    },
    [apolloLimit, load],
  );

  return (
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader title="Outreach" />

      {loading ? (
        <p className="mt-6 text-sm text-text-muted">Loading investor list…</p>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {apiTemplateStale ? (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Preview below is current, but the API is still on an older template (v
          {status?.template_version ?? "?"}). Redeploy the API before sending test
          emails or blasting investors.
        </div>
      ) : null}

      {status ? (
        <>
          <section className="mt-6 grid gap-3 sm:grid-cols-3">
            <StatCard label="Leads in list" value={String(status.total_contacts)} />
            <StatCard label="Already emailed" value={String(status.sent_count)} />
            <StatCard label="Pending send" value={String(status.pending_count)} />
          </section>

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Lead list</h2>
            <p className="mt-1 text-sm text-text-muted">
              Apollo is only used to find VC leads and add them to the list. Sending happens
              below via Resend.
            </p>

            {!status.apollo_configured ? (
              <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                Set <code className="text-xs">APOLLO_API_KEY</code> on the API to fetch leads.
              </p>
            ) : null}

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Leads to fetch">
                <input
                  className="w-full min-w-[160px] rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={1}
                  max={500}
                  value={apolloLimit}
                  onChange={(e) => setApolloLimit(e.target.value)}
                />
              </Field>
              <button
                type="button"
                disabled={apolloBusy || !status.apollo_configured}
                className="h-10 shrink-0 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void runApollo(true)}
              >
                Preview
              </button>
              <button
                type="button"
                disabled={apolloBusy || !status.apollo_configured}
                className="h-10 shrink-0 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-40"
                onClick={() => {
                  if (
                    !window.confirm(
                      `Add up to ${apolloLimit || 100} new leads from Apollo to the list?`,
                    )
                  ) {
                    return;
                  }
                  void runApollo(false);
                }}
              >
                Add leads
              </button>
            </div>

            {apolloResult ? (
              <div className="mt-4 space-y-2 text-sm text-text-secondary">
                <p>
                  {apolloResult.dry_run ? "Preview" : "Added"}:{" "}
                  {apolloResult.dry_run ? "would add" : "added"} {apolloResult.added} leads (
                  {apolloResult.enriched} with email, {apolloResult.skipped_existing} already in
                  list
                  {apolloResult.skipped_invalid
                    ? `, ${apolloResult.skipped_invalid} invalid`
                    : ""}
                  ). Apollo pages {apolloResult.start_page}
                  {apolloResult.end_page !== apolloResult.start_page
                    ? `–${apolloResult.end_page}`
                    : ""}
                  {apolloResult.dry_run
                    ? ` — next import starts at page ${apolloResult.next_page}`
                    : ` — next run starts at page ${apolloResult.next_page}`}
                  .
                </p>
                {apolloResult.sample?.length ? (
                  <ul className="list-inside list-disc text-text-muted">
                    {apolloResult.sample.slice(0, 5).map((row) => (
                      <li key={row.email}>
                        {row.first_name} · {row.fund_name || "Unknown fund"} · {row.email}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </section>

          {!status.resend_configured ? (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              Resend is not configured on the API — set <code className="text-xs">RESEND_API_KEY</code>{" "}
              before sending.
            </p>
          ) : null}

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Intro email</h2>
            <p className="mt-1 text-sm text-text-muted">
              Plain intro to book 20-minute calls via reply. Sent from{" "}
              <code className="text-xs">{VC_OUTREACH_FROM_EMAIL}</code> with{" "}
              <code className="text-xs">{VC_OUTREACH_CC}</code> CC&apos;d.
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
              <Field label="Weeks">
                <input
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                  type="number"
                  min={1}
                  value={weeksLive}
                  onChange={(e) => setWeeksLive(Number(e.target.value) || 1)}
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

            <p className="mt-4 text-sm font-medium text-text-secondary">
              Subject: <span className="text-text-primary">{preview.subject}</span>
            </p>

            <div className="mt-4 overflow-hidden rounded-xl border border-border bg-[#0a0a0a]">
              <iframe
                title="Email preview"
                className="h-[480px] w-full border-0 bg-white"
                srcDoc={preview.html}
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
                disabled={busy || !testEmail.trim() || !status.resend_configured || apiTemplateStale}
                className="h-10 shrink-0 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void post("test")}
              >
                Send test
              </button>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                disabled={busy || apiTemplateStale}
                className="rounded-lg border border-border-soft px-4 py-2 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void post("send", true)}
              >
                Preview count (dry run)
              </button>
              <button
                type="button"
                disabled={
                  busy || !status.resend_configured || status.pending_count === 0 || apiTemplateStale
                }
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
