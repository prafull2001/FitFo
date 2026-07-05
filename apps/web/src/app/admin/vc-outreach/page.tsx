"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";
import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import {
  buildOutreachPreview,
  VC_OUTREACH_CC,
  VC_OUTREACH_FROM_EMAIL,
  VC_OUTREACH_TEMPLATE_VERSION,
  type OutreachMetrics,
} from "@/lib/vcOutreachEmail";
import {
  countNamedTargetLines,
  DEFAULT_NAMED_TARGETS,
  mergeNamedTargetLines,
  NAMED_TARGET_PRESETS,
} from "@/lib/vcOutreachNamedPresets";

const API = "/api/admin/vc-outreach";

const SEGMENT_LABELS: Record<string, string> = {
  warm: "Warm / angels",
  micro_fund: "Micro / pre-seed",
  creator_consumer: "Creator / consumer",
  brand_name: "Brand-name",
};
const SEGMENT_OPTIONS = Object.keys(SEGMENT_LABELS);

const STATUS_LABELS: Record<string, string> = {
  not_contacted: "Not contacted",
  contacted: "Contacted",
  replied: "Replied",
  call_booked: "Call booked",
  interested: "Interested",
  diligence: "Diligence",
  committed: "Committed",
  wired: "Wired",
  passed: "Passed",
};
const STATUS_OPTIONS = Object.keys(STATUS_LABELS);

interface PipelineContact {
  email: string;
  first_name: string;
  investor_name?: string;
  fund_name: string;
  title?: string;
  linkedin_url?: string;
  segment: string;
  status: string;
  last_touch?: string;
  next_follow_up?: string;
  notes?: string;
  commitment_usd?: number;
}

interface OutreachStatus {
  total_contacts: number;
  sent_count: number;
  pending_count: number;
  segments?: Record<string, { total: number; pending: number; target: number }>;
  pipeline?: Record<string, number>;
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
  cached?: number;
  dry_run: boolean;
  mode?: string;
  segment?: string;
  jobs_scanned?: number;
  targets_requested?: number;
  targets_matched?: number;
  unmatched_targets?: string[];
  start_page: number;
  end_page: number;
  next_page: number;
  sample?: Array<{
    email: string;
    first_name: string;
    fund_name: string;
    title?: string;
    fitfo_target_label?: string;
    fitfo_target_tier?: number;
    search_target?: string;
    search_query?: string;
  }>;
}

type PendingConfirm = {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  variant?: "default" | "danger";
  action: () => void;
};

export default function AdminVcOutreachPage() {
  const [status, setStatus] = useState<OutreachStatus | null>(null);
  const [arrUsd, setArrUsd] = useState(106_000);
  const [accounts, setAccounts] = useState(15_000);
  const [weeksLive, setWeeksLive] = useState(6);
  const [replyTo, setReplyTo] = useState("arjun@fitfo.app");
  const [testEmail, setTestEmail] = useState("");
  const [limit, setLimit] = useState("");
  const [apolloLimit, setApolloLimit] = useState("100");
  const [apolloSegment, setApolloSegment] = useState("micro_fund");
  const [namedTargets, setNamedTargets] = useState(DEFAULT_NAMED_TARGETS);
  const [sendSegment, setSendSegment] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [apolloBusy, setApolloBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BlastResult | null>(null);
  const [apolloResult, setApolloResult] = useState<ApolloImportResult | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);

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
      segment: sendSegment || null,
    }),
    [accounts, arrUsd, limit, replyTo, sendSegment, weeksLive],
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
    async (
      dryRun: boolean,
      mode: "general" | "priority" | "named" = "general",
    ) => {
      setApolloBusy(true);
      setError(null);
      setApolloResult(null);
      try {
        const res = await fetch(`${API}?action=apollo`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            limit:
              mode === "named"
                ? Math.min(500, Math.max(50, countNamedTargetLines(namedTargets)))
                : Number(apolloLimit) || 100,
            dry_run: dryRun,
            mode,
            ...(mode === "general" ? { segment: apolloSegment } : {}),
            ...(mode === "named" ? { targets: namedTargets } : {}),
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
    [apolloLimit, apolloSegment, load, namedTargets],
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

          {status.segments ? (
            <section className="mt-3 grid gap-3 sm:grid-cols-4">
              {SEGMENT_OPTIONS.map((seg) => {
                const info = status.segments?.[seg];
                if (!info) return null;
                const pct = Math.min(100, Math.round((info.total / info.target) * 100));
                return (
                  <div key={seg} className="rounded-xl border border-border bg-surface px-4 py-3">
                    <p className="text-xs uppercase tracking-wide text-text-muted">
                      {SEGMENT_LABELS[seg]}
                    </p>
                    <p className="mt-1 font-display text-lg font-bold text-text-primary">
                      {info.total}
                      <span className="text-sm font-normal text-text-muted"> / {info.target}</span>
                    </p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </section>
          ) : null}

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Lead list</h2>
            <p className="mt-1 text-sm text-text-muted">
              Apollo is only used to find VC leads and add them to the list. Sending happens
              below via Resend. Use priority scrape for tier-1/2 funds (Night, Slow, SignalFire,
              776, Forerunner, etc.) and strategic operator angels (Patreon, Strava, Whoop,
              Peloton, etc.).
            </p>

            {!status.apollo_configured ? (
              <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                Set <code className="text-xs">APOLLO_API_KEY</code> on the API to fetch leads.
              </p>
            ) : null}

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Segment">
                <select
                  className="h-10 w-full min-w-[180px] rounded-xl border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary/50"
                  value={apolloSegment}
                  onChange={(e) => setApolloSegment(e.target.value)}
                >
                  {SEGMENT_OPTIONS.map((seg) => (
                    <option key={seg} value={seg}>
                      {SEGMENT_LABELS[seg]}
                    </option>
                  ))}
                </select>
              </Field>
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
                  setConfirm({
                    title: "Add Apollo leads?",
                    body: `Add up to ${apolloLimit || 100} new leads from Apollo to the list?`,
                    confirmLabel: "Add leads",
                    action: () => void runApollo(false),
                  });
                }}
              >
                Add leads
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
              <p className="text-xs text-text-muted sm:mr-auto sm:max-w-md">
                Priority targets: Night Ventures, Slow/Creator Fund, CreatorLed, SignalFire, 776,
                Forerunner, Lerer Hippeau, Creator Ventures + operators at Patreon, Kajabi,
                Strava, Whoop, Peloton, and similar.
              </p>
              <button
                type="button"
                disabled={apolloBusy || !status.apollo_configured}
                className="h-10 shrink-0 rounded-lg border border-primary/40 px-4 text-sm font-medium text-primary disabled:opacity-40"
                onClick={() => void runApollo(true, "priority")}
              >
                Preview priority
              </button>
              <button
                type="button"
                disabled={apolloBusy || !status.apollo_configured}
                className="h-10 shrink-0 rounded-lg border border-primary/40 bg-primary/10 px-4 text-sm font-semibold text-primary disabled:opacity-40"
                onClick={() => {
                  setConfirm({
                    title: "Scrape priority targets?",
                    body: `Search Apollo for tier-1/2 funds and strategic operator angels, adding up to ${apolloLimit || 100} new leads?`,
                    confirmLabel: "Scrape & add",
                    action: () => void runApollo(false, "priority"),
                  });
                }}
              >
                Scrape priority
              </button>
            </div>

            <div className="mt-6 rounded-xl border border-border-soft bg-surface-elevated/40 p-4">
              <h3 className="text-sm font-semibold text-text-primary">Search by name</h3>
              <p className="mt-1 text-xs text-text-muted">
                Paste one person per line:{" "}
                <code className="text-[11px]">Name | Company | Title</code>. Company and title
                are optional. Commas and tabs also work.
              </p>
              <textarea
                className="mt-3 min-h-[180px] w-full rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-xs text-text-primary outline-none focus:border-primary/50"
                value={namedTargets}
                onChange={(e) => setNamedTargets(e.target.value)}
                placeholder={"Sam Lessin | Slow Ventures\nChris Farmer | SignalFire | Partner"}
                spellCheck={false}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {NAMED_TARGET_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-secondary hover:border-primary/40 hover:text-primary"
                    onClick={() => setNamedTargets(preset.lines)}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-muted hover:text-text-secondary"
                  onClick={() =>
                    setNamedTargets((current) =>
                      mergeNamedTargetLines(
                        current,
                        NAMED_TARGET_PRESETS.find((p) => p.id === "signalfire_full")!.lines,
                      ),
                    )
                  }
                >
                  + SignalFire full team
                </button>
                <button
                  type="button"
                  className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-muted hover:text-text-secondary"
                  onClick={() =>
                    setNamedTargets((current) =>
                      mergeNamedTargetLines(
                        current,
                        NAMED_TARGET_PRESETS.find((p) => p.id === "776_full")!.lines,
                      ),
                    )
                  }
                >
                  + 776 full team
                </button>
                <button
                  type="button"
                  className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-muted hover:text-text-secondary"
                  onClick={() =>
                    setNamedTargets((current) =>
                      mergeNamedTargetLines(
                        current,
                        NAMED_TARGET_PRESETS.find((p) => p.id === "forerunner_full")!.lines,
                      ),
                    )
                  }
                >
                  + Forerunner full team
                </button>
                <button
                  type="button"
                  className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-muted hover:text-text-secondary"
                  onClick={() =>
                    setNamedTargets((current) =>
                      mergeNamedTargetLines(
                        current,
                        NAMED_TARGET_PRESETS.find((p) => p.id === "lerer_full")!.lines,
                      ),
                    )
                  }
                >
                  + Lerer Hippeau full team
                </button>
              </div>
              <p className="mt-2 text-[11px] text-text-muted">
                {countNamedTargetLines(namedTargets)} people in list · click a preset to replace, or
                use + to append
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={apolloBusy || !status.apollo_configured || !namedTargets.trim()}
                  className="h-9 rounded-lg border border-border-soft px-3 text-sm font-medium text-text-secondary disabled:opacity-40"
                  onClick={() => void runApollo(true, "named")}
                >
                  Preview names
                </button>
                <button
                  type="button"
                  disabled={apolloBusy || !status.apollo_configured || !namedTargets.trim()}
                  className="h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-black disabled:opacity-40"
                  onClick={() => {
                    const lines = countNamedTargetLines(namedTargets);
                    setConfirm({
                      title: "Add named leads?",
                      body: `Look up ${lines} people on Apollo and add any new matches to the list?`,
                      confirmLabel: "Add to list",
                      action: () => void runApollo(false, "named"),
                    });
                  }}
                >
                  Add to list
                </button>
              </div>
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
                  {apolloResult.cached ? `, ${apolloResult.cached} from cache` : ""}
                  ).
                  {apolloResult.mode === "named" ? (
                    <>
                      {" "}
                      Matched {apolloResult.targets_matched ?? 0} of{" "}
                      {apolloResult.targets_requested ?? 0} names.
                    </>
                  ) : apolloResult.mode === "priority" ? (
                    <>
                      {" "}
                      Scanned {apolloResult.jobs_scanned ?? 0} priority target
                      {(apolloResult.jobs_scanned ?? 0) === 1 ? "" : "s"} (tier funds + strategic
                      angels).
                    </>
                  ) : (
                    <>
                      {" "}
                      Apollo pages {apolloResult.start_page}
                      {apolloResult.end_page !== apolloResult.start_page
                        ? `–${apolloResult.end_page}`
                        : ""}
                      {apolloResult.dry_run
                        ? ` — next import starts at page ${apolloResult.next_page}`
                        : ` — next run starts at page ${apolloResult.next_page}`}
                      .
                    </>
                  )}
                </p>
                {apolloResult.unmatched_targets?.length ? (
                  <p className="text-amber-300">
                    No match: {apolloResult.unmatched_targets.join("; ")}
                  </p>
                ) : null}
                {apolloResult.sample?.length ? (
                  <ul className="list-inside list-disc text-text-muted">
                    {apolloResult.sample.slice(0, 10).map((row) => (
                      <li key={`${row.email}-${row.search_target ?? row.fund_name}`}>
                        {row.first_name}
                        {row.title ? ` (${row.title})` : ""} ·{" "}
                        {row.search_query ? `${row.search_query} · ` : ""}
                        {row.fitfo_target_label
                          ? `${row.fitfo_target_label}${row.fitfo_target_tier ? ` (T${row.fitfo_target_tier})` : ""} · `
                          : ""}
                        {row.fund_name || "Unknown fund"} · {row.email}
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

            <div className="mt-6 flex flex-wrap items-end gap-3">
              <Field label="Send to segment">
                <select
                  className="h-10 min-w-[200px] rounded-xl border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary/50"
                  value={sendSegment}
                  onChange={(e) => setSendSegment(e.target.value)}
                >
                  <option value="">All segments</option>
                  {SEGMENT_OPTIONS.map((seg) => (
                    <option key={seg} value={seg}>
                      {SEGMENT_LABELS[seg]}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                type="button"
                disabled={busy || apiTemplateStale}
                className="h-10 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-secondary disabled:opacity-40"
                onClick={() => void post("send", true)}
              >
                Preview count (dry run)
              </button>
              <button
                type="button"
                disabled={
                  busy || !status.resend_configured || status.pending_count === 0 || apiTemplateStale
                }
                className="h-10 rounded-lg bg-primary px-5 text-sm font-semibold text-black disabled:opacity-40"
                onClick={() => {
                  const segLabel = sendSegment
                    ? `the ${SEGMENT_LABELS[sendSegment] ?? sendSegment} segment`
                    : "all segments";
                  setConfirm({
                    title: "Send investor emails?",
                    body: `Send investor email to ${limit.trim() || "all"} pending contacts in ${segLabel}? This uses Resend and cannot be undone.`,
                    confirmLabel: "Send",
                    variant: "danger",
                    action: () => void post("send", false),
                  });
                }}
              >
                {sendSegment ? `Send to ${SEGMENT_LABELS[sendSegment]}` : "Send to all pending"}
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

          <PipelineSection />
        </>
      ) : null}

      <AdminConfirmModal
        open={confirm !== null}
        title={confirm?.title ?? ""}
        confirmLabel={confirm?.confirmLabel ?? "Confirm"}
        variant={confirm?.variant ?? "default"}
        busy={busy || apolloBusy}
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
    </main>
  );
}

const INPUT_SM =
  "rounded-lg border border-border bg-surface px-2 py-1.5 text-xs text-text-primary outline-none focus:border-primary/50";

function PipelineSection() {
  const [contacts, setContacts] = useState<PipelineContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterSegment, setFilterSegment] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [search, setSearch] = useState("");
  const [savingEmail, setSavingEmail] = useState<string | null>(null);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API}?action=contacts`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to load pipeline (${res.status}).`);
      const json = (await res.json()) as { contacts: PipelineContact[] };
      setContacts(json.contacts ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pipeline.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  const saveContact = useCallback(
    async (email: string, updates: Partial<PipelineContact>) => {
      setContacts((prev) =>
        prev.map((c) => (c.email === email ? { ...c, ...updates } : c)),
      );
      setSavingEmail(email);
      try {
        const res = await fetch(`${API}?action=contacts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, ...updates }),
        });
        if (!res.ok) {
          const json = (await res.json()) as { detail?: string };
          throw new Error(json.detail || `Save failed (${res.status}).`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Save failed.");
        void loadContacts();
      } finally {
        setSavingEmail(null);
      }
    },
    [loadContacts],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (filterSegment && c.segment !== filterSegment) return false;
      if (filterStatus && c.status !== filterStatus) return false;
      if (
        q &&
        ![c.investor_name, c.first_name, c.fund_name, c.email, c.title]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [contacts, filterSegment, filterStatus, search]);

  const committedUsd = useMemo(
    () =>
      contacts
        .filter((c) => c.status === "committed" || c.status === "wired")
        .reduce((sum, c) => sum + (c.commitment_usd ?? 0), 0),
    [contacts],
  );

  return (
    <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-text-primary">Pipeline</h2>
          <p className="mt-1 text-sm text-text-muted">
            {visible.length} of {contacts.length} investors
            {committedUsd > 0
              ? ` · $${committedUsd.toLocaleString("en-US")} committed/wired`
              : ""}
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          className="h-9 rounded-lg border border-border-soft px-3 text-xs font-medium text-text-secondary disabled:opacity-40"
          onClick={() => void loadContacts()}
        >
          Refresh
        </button>
      </div>

      {error ? (
        <p className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-3">
        <select
          className={`h-9 ${INPUT_SM}`}
          value={filterSegment}
          onChange={(e) => setFilterSegment(e.target.value)}
        >
          <option value="">All segments</option>
          {SEGMENT_OPTIONS.map((seg) => (
            <option key={seg} value={seg}>
              {SEGMENT_LABELS[seg]}
            </option>
          ))}
        </select>
        <select
          className={`h-9 ${INPUT_SM}`}
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <input
          className={`h-9 min-w-[200px] flex-1 ${INPUT_SM}`}
          placeholder="Search investor, fund, email…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-text-muted">Loading pipeline…</p>
      ) : (
        <div className="mt-4 max-h-[560px] overflow-auto rounded-xl border border-border">
          <table className="w-full min-w-[1100px] border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b border-border text-[11px] uppercase tracking-wide text-text-muted">
                <th className="px-3 py-2">Investor</th>
                <th className="px-3 py-2">Fund</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Fit</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Last touch</th>
                <th className="px-3 py-2">Next follow-up</th>
                <th className="px-3 py-2">Commitment</th>
                <th className="px-3 py-2">Notes</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => (
                <tr
                  key={c.email}
                  className={`border-b border-border/60 align-top ${
                    savingEmail === c.email ? "opacity-60" : ""
                  }`}
                >
                  <td className="px-3 py-2">
                    <p className="font-medium text-text-primary">
                      {c.investor_name || c.first_name}
                    </p>
                    {c.title ? <p className="text-text-muted">{c.title}</p> : null}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">
                    {c.fund_name || "—"}
                  </td>
                  <td className="px-3 py-2 text-text-secondary">{c.email}</td>
                  <td className="px-3 py-2">
                    <select
                      className={INPUT_SM}
                      value={c.segment}
                      onChange={(e) => void saveContact(c.email, { segment: e.target.value })}
                    >
                      {SEGMENT_OPTIONS.map((seg) => (
                        <option key={seg} value={seg}>
                          {SEGMENT_LABELS[seg]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      className={INPUT_SM}
                      value={c.status}
                      onChange={(e) => void saveContact(c.email, { status: e.target.value })}
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 text-text-muted">{c.last_touch || "—"}</td>
                  <td className="px-3 py-2">
                    <input
                      type="date"
                      className={INPUT_SM}
                      value={c.next_follow_up || ""}
                      onChange={(e) =>
                        void saveContact(c.email, { next_follow_up: e.target.value })
                      }
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      placeholder="$"
                      className={`w-24 ${INPUT_SM}`}
                      defaultValue={c.commitment_usd || ""}
                      onBlur={(e) => {
                        const value = Number(e.target.value) || 0;
                        if (value !== (c.commitment_usd ?? 0)) {
                          void saveContact(c.email, { commitment_usd: value });
                        }
                      }}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className={`w-48 ${INPUT_SM}`}
                      placeholder="Notes…"
                      defaultValue={c.notes || ""}
                      onBlur={(e) => {
                        const value = e.target.value.trim();
                        if (value !== (c.notes || "")) {
                          void saveContact(c.email, { notes: value });
                        }
                      }}
                    />
                  </td>
                </tr>
              ))}
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-text-muted">
                    No investors match the current filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </section>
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
