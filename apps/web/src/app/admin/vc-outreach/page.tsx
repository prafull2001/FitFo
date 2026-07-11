"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import {
  ApolloScrapePresets,
  type ScrapePreset,
} from "@/components/admin/ApolloScrapePresets";
import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";
import { AdminPageHeader, ADMIN_PAGE_MAIN_WIDE_CLASS } from "@/components/admin/AdminPageHeader";
import {
  buildOutreachPreview,
  VC_OUTREACH_SENDERS,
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
const PREVIEW_INBOX = "arjunpkulkarni@gmail.com";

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

interface AutopilotStatus {
  enabled: boolean;
  running: boolean;
  phase: string;
  note: string;
  finished_reason?: string | null;
  sent_total: number;
  scraped_total: number;
  started_at?: string;
  updated_at?: string;
}

interface OutreachStatus {
  total_contacts: number;
  sent_count: number;
  pending_count: number;
  segments?: Record<string, { total: number; pending: number; target: number }>;
  pipeline?: Record<string, number>;
  resend_configured: boolean;
  reply_webhook_configured?: boolean;
  apollo_configured?: boolean;
  template_version?: number;
  defaults: {
    arr_usd: number;
    accounts: number;
    weeks_live: number;
    senders: string[];
    reply_to: string;
  };
  send_plan?: SendPlanStatus;
  cancel_requested?: boolean;
  autopilot?: AutopilotStatus;
}

interface BlastResult {
  candidates: number;
  sent: number;
  failed: number;
  skipped: number;
  dry_run: boolean;
  queued?: boolean;
  planned?: number;
  deferred?: number;
  pending_total?: number;
  daily_cap?: number;
  sent_today?: number;
  remaining_today?: number;
  estimated_minutes?: number;
}

interface SendPlanStatus {
  daily_cap: number;
  batch_cap: number;
  min_delay_sec: number;
  max_delay_sec: number;
  sent_today: number;
  remaining_today: number;
  senders?: Array<{
    from_email: string;
    sent_today: number;
    daily_cap: number;
    remaining_today: number;
  }>;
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
  queued?: boolean;
  mode?: string;
  segment?: string;
  limit?: number;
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

interface OpenvcImportResult {
  queued?: boolean;
  funds_in_csv?: number;
  added?: number;
  funds_scanned?: number;
  dry_run?: boolean;
  limit?: number;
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
  const [arrUsd, setArrUsd] = useState(115_000);
  const [accounts, setAccounts] = useState(20_000);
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
  const [openvcFile, setOpenvcFile] = useState<File | null>(null);
  const [openvcLimit, setOpenvcLimit] = useState("2545");
  const [openvcBusy, setOpenvcBusy] = useState(false);
  const [openvcResult, setOpenvcResult] = useState<OpenvcImportResult | null>(null);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [pipelineRefreshKey, setPipelineRefreshKey] = useState(0);

  const bumpPipeline = useCallback(() => {
    setPipelineRefreshKey((k) => k + 1);
  }, []);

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

  const sendPlan = status?.send_plan;
  const plannedBatchSize = useMemo(() => {
    if (!sendPlan) return 0;
    const manual = limit.trim() ? Number(limit) : null;
    const cap = manual
      ? Math.min(manual, sendPlan.batch_cap, sendPlan.remaining_today)
      : Math.min(sendPlan.batch_cap, sendPlan.remaining_today);
    return Math.max(0, cap || 0);
  }, [limit, sendPlan]);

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

  // Autopilot works in the background for hours; keep the numbers fresh.
  const autopilotEnabled = status?.autopilot?.enabled ?? false;
  useEffect(() => {
    if (!autopilotEnabled) return;
    const id = window.setInterval(() => {
      void load();
      bumpPipeline();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [autopilotEnabled, bumpPipeline, load]);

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
          bumpPipeline();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
      } finally {
        setBusy(false);
      }
    },
    [apiTemplateStale, bumpPipeline, load, payload, testEmail],
  );

  const startAutopilot = useCallback(async () => {
    if (apiTemplateStale) {
      setError(
        "The API is still on an old email template. Redeploy the API before sending.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API}?action=autopilot`, { method: "POST" });
      const json = (await res.json()) as { detail?: string; ok?: boolean };
      if (!res.ok) {
        throw new Error(json.detail || `Autopilot failed to start (${res.status}).`);
      }
      void load();
      bumpPipeline();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Autopilot failed to start.");
    } finally {
      setBusy(false);
    }
  }, [apiTemplateStale, bumpPipeline, load]);

  const sendPreviewEmail = useCallback(async () => {
    if (apiTemplateStale) {
      setError(
        "The API is still on an old email template. Redeploy the API before sending.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    setPreviewNotice(null);
    try {
      const res = await fetch(`${API}?action=test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, to: PREVIEW_INBOX }),
      });
      const json = (await res.json()) as { detail?: string; ok?: boolean };
      if (!res.ok) {
        throw new Error(json.detail || `Preview send failed (${res.status}).`);
      }
      setPreviewNotice(
        `Preview sent to ${PREVIEW_INBOX}. Subject is prefixed with [TEST].`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview send failed.");
    } finally {
      setBusy(false);
    }
  }, [apiTemplateStale, payload]);

  const cancelSend = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API}?action=cancel`, { method: "POST" });
      const json = (await res.json()) as { detail?: string; ok?: boolean };
      if (!res.ok) {
        throw new Error(json.detail || `Cancel failed (${res.status}).`);
      }
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancel failed.");
    } finally {
      setBusy(false);
    }
  }, [load]);

  const runApollo = useCallback(
    async (
      dryRun: boolean,
      mode: "general" | "priority" | "named" | "saas_funds" = "general",
      segmentOverride?: string,
    ) => {
      setApolloBusy(true);
      setError(null);
      setApolloResult(null);
      const segment = segmentOverride || apolloSegment;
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
            ...(mode === "general" ? { segment } : {}),
            ...(mode === "named" ? { targets: namedTargets } : {}),
          }),
        });
        const raw = await res.text();
        let json: ApolloImportResult & { detail?: string };
        try {
          json = JSON.parse(raw) as ApolloImportResult & { detail?: string };
        } catch {
          if (res.status === 504 || raw.trimStart().startsWith("<")) {
            throw new Error(
              dryRun
                ? "Preview timed out. Try a lower lead limit or use a curated scrape below."
                : "Request timed out before the server could respond. Redeploy the API, then try again.",
            );
          }
          throw new Error(`Apollo import failed (${res.status}).`);
        }
        if (!res.ok) {
          throw new Error(json.detail || `Apollo import failed (${res.status}).`);
        }
        setApolloResult(json);
        if (json.queued) {
          window.setTimeout(() => {
            void load();
            bumpPipeline();
          }, 20_000);
          window.setTimeout(() => {
            void load();
            bumpPipeline();
          }, 60_000);
        } else if (!dryRun) {
          void load();
          bumpPipeline();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Apollo import failed.");
      } finally {
        setApolloBusy(false);
      }
    },
    [apolloLimit, apolloSegment, bumpPipeline, load, namedTargets],
  );

  const confirmApolloAdd = useCallback(
    (segment?: string) => {
      const label = segment ? SEGMENT_LABELS[segment] ?? segment : "Apollo";
      setConfirm({
        title: segment ? `Add ${label} leads?` : "Add Apollo leads?",
        body: `Add up to ${apolloLimit || 100} new ${segment ? label.toLowerCase() : ""} leads from Apollo? The import runs in the background so this page won't freeze.`,
        confirmLabel: "Add leads",
        action: () => void runApollo(false, "general", segment),
      });
    },
    [apolloLimit, runApollo],
  );

  const runOpenvcImport = useCallback(
    async (dryRun: boolean) => {
      if (!openvcFile) {
        setError("Choose an OpenVC CSV file first.");
        return;
      }
      setOpenvcBusy(true);
      setError(null);
      setOpenvcResult(null);
      try {
        const form = new FormData();
        form.append("file", openvcFile);
        form.append("limit", openvcLimit.trim() || "2545");
        form.append("dry_run", dryRun ? "true" : "false");
        const res = await fetch(`${API}?action=openvc`, {
          method: "POST",
          body: form,
        });
        const raw = await res.text();
        let json: OpenvcImportResult & { detail?: string };
        try {
          json = JSON.parse(raw) as OpenvcImportResult & { detail?: string };
        } catch {
          throw new Error(
            res.status === 504
              ? "OpenVC import timed out. Try a lower limit first."
              : `OpenVC import failed (${res.status}).`,
          );
        }
        if (!res.ok) {
          throw new Error(String(json.detail || `OpenVC import failed (${res.status}).`));
        }
        setOpenvcResult(json);
        if (json.queued) {
          window.setTimeout(() => {
            void load();
            bumpPipeline();
          }, 30_000);
          window.setTimeout(() => {
            void load();
            bumpPipeline();
          }, 120_000);
        } else if (!dryRun) {
          void load();
          bumpPipeline();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "OpenVC import failed.");
      } finally {
        setOpenvcBusy(false);
      }
    },
    [bumpPipeline, load, openvcFile, openvcLimit],
  );

  return (
    <main className={`${ADMIN_PAGE_MAIN_WIDE_CLASS} flex min-h-dvh flex-col pb-16`}>
      <AdminPageHeader
        title="VC outreach"
        description="One flow: pull leads from Apollo, preview the intro email, send via Resend, then track everyone in the list below."
      />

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
          <div className="mt-6 flex flex-wrap items-stretch gap-3">
            <StatCard label="Leads in list" value={String(status.total_contacts)} />
            <StatCard label="Already emailed" value={String(status.sent_count)} />
            <StatCard label="Pending send" value={String(status.pending_count)} />
            {status.segments
              ? SEGMENT_OPTIONS.map((seg) => {
                  const info = status.segments?.[seg];
                  if (!info) return null;
                  const pct = Math.min(100, Math.round((info.total / info.target) * 100));
                  return (
                    <div
                      key={seg}
                      className="min-w-[140px] flex-1 rounded-xl border border-border bg-surface px-4 py-3"
                    >
                      <p className="text-[11px] uppercase tracking-wide text-text-muted">
                        {SEGMENT_LABELS[seg]}
                      </p>
                      <p className="mt-1 font-display text-lg font-bold text-text-primary">
                        {info.total}
                        <span className="text-sm font-normal text-text-muted">
                          {" "}
                          / {info.target}
                        </span>
                      </p>
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              : null}
          </div>

          <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 px-5 py-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 max-w-2xl">
                <h2 className="font-display text-lg font-bold text-text-primary">
                  Email all VCs
                </h2>
                <p className="mt-1 text-sm text-text-muted">
                  Sends the $500K-commitment update to every investor not yet emailed
                  ({status.pending_count} pending), paced at {sendPlan?.daily_cap ?? 100}
                  /day. When the list runs dry it scrapes more from Apollo (Track A:
                  micro / pre-seed funds for $250K–$750K checks; Track B: strategic
                  angels and operators for $25K–$100K checks) and keeps going every day
                  until everyone is emailed. CCs nirv@fitfo.app. Use Preview to send one [TEST]
                  email to {PREVIEW_INBOX} before starting autopilot.
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !status.resend_configured || apiTemplateStale}
                  className="h-11 rounded-lg border border-border px-5 text-sm font-semibold text-text-primary disabled:opacity-40"
                  onClick={() => void sendPreviewEmail()}
                >
                  Preview
                </button>
                {status.autopilot?.enabled ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="h-11 rounded-lg border border-red-500/40 px-5 text-sm font-semibold text-red-300 disabled:opacity-40"
                    onClick={() => {
                      setConfirm({
                        title: "Stop emailing all VCs?",
                        body: "Autopilot halts after the email in flight finishes. Already-sent messages cannot be recalled.",
                        confirmLabel: "Stop",
                        variant: "danger",
                        action: () => void cancelSend(),
                      });
                    }}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !status.resend_configured || apiTemplateStale}
                    className="h-11 rounded-lg bg-primary px-5 text-sm font-semibold text-black disabled:opacity-40"
                    onClick={() => {
                      setConfirm({
                        title: "Email all VCs?",
                        body: `Start autopilot? It emails all ${status.pending_count} pending investors (${sendPlan?.daily_cap ?? 100}/day with 45–90s spacing), scrapes more leads from Apollo when the list is empty, and keeps going until everyone has been emailed. It resumes on its own every day.`,
                        confirmLabel: "Start autopilot",
                        variant: "danger",
                        action: () => void startAutopilot(),
                      });
                    }}
                  >
                    Email all VCs
                  </button>
                )}
              </div>
            </div>
            {previewNotice ? (
              <p className="mt-3 rounded-lg bg-surface-elevated/50 px-3 py-2 text-sm text-emerald-200/90">
                {previewNotice}
              </p>
            ) : null}
            {status.autopilot?.enabled ? (
              <p className="mt-3 rounded-lg bg-surface-elevated/50 px-3 py-2 text-sm text-emerald-200/90">
                Autopilot is on — {status.autopilot.note || "working"} ·{" "}
                {status.autopilot.sent_total} sent this run
                {status.autopilot.scraped_total
                  ? ` · ${status.autopilot.scraped_total} leads scraped`
                  : ""}
                {status.autopilot.updated_at
                  ? ` · last activity ${status.autopilot.updated_at}`
                  : ""}
              </p>
            ) : status.autopilot?.finished_reason === "all_done" ? (
              <p className="mt-3 rounded-lg bg-surface-elevated/50 px-3 py-2 text-sm text-text-secondary">
                Autopilot finished: everyone in the list has been emailed and Apollo had
                no new leads. Sent {status.autopilot.sent_total} this run.
              </p>
            ) : null}
          </div>

          {!status.reply_webhook_configured ? (
            <p className="mt-4 rounded-xl border border-border-soft bg-surface-elevated/40 px-4 py-3 text-sm text-text-muted">
              Replies are manual unless Resend inbound is wired: enable receiving on{" "}
              <code className="text-xs">fitfo.app</code>, add webhook{" "}
              <code className="text-xs">/webhooks/resend</code> (event{" "}
              <code className="text-xs">email.received</code>), and set{" "}
              <code className="text-xs">RESEND_WEBHOOK_SECRET</code> on the API.
            </p>
          ) : (
            <p className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-200/90">
              Reply tracking is on — when an investor emails your Resend inbox, their pipeline
              row moves to <strong>Replied</strong> automatically.
            </p>
          )}

          {!status.apollo_configured ? (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              Set <code className="text-xs">APOLLO_API_KEY</code> on the API to fetch leads.
            </p>
          ) : null}

          {!status.resend_configured ? (
            <p className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              Resend is not configured — set <code className="text-xs">RESEND_API_KEY</code> on
              the API before sending.
            </p>
          ) : null}

          <div className="mt-6 overflow-hidden rounded-2xl border border-border bg-surface">
            <FlowStep
              step={1}
              title="Find leads"
              description="Apollo adds investors to your list. Sending happens in step 3 via Resend."
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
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
                  onClick={() => confirmApolloAdd()}
                >
                  Add leads
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {(["creator_consumer", "micro_fund", "warm", "brand_name"] as const).map(
                  (seg) => (
                    <button
                      key={seg}
                      type="button"
                      disabled={apolloBusy || !status.apollo_configured}
                      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                        apolloSegment === seg
                          ? "border-primary/50 bg-primary/10 text-primary"
                          : "border-border-soft text-text-secondary hover:border-primary/30 hover:text-primary"
                      }`}
                      onClick={() => {
                        setApolloSegment(seg);
                        confirmApolloAdd(seg);
                      }}
                    >
                      {SEGMENT_LABELS[seg]}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  disabled={apolloBusy || !status.apollo_configured}
                  className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary disabled:opacity-40"
                  onClick={() => confirmApolloAdd(apolloSegment)}
                >
                  Add {SEGMENT_LABELS[apolloSegment]} leads
                </button>
              </div>

              <div className="mt-6 rounded-xl border border-border-soft bg-surface-elevated/30 p-4">
                <h3 className="text-sm font-semibold text-text-primary">Import OpenVC CSV</h3>
                <p className="mt-1 text-xs text-text-muted">
                  Upload an OpenVC export. We look up one partner email per fund via Apollo using
                  each fund&apos;s website domain, then add them to the leads list below.
                </p>
                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Field label="CSV file">
                    <input
                      accept=".csv,text/csv"
                      className="block w-full text-xs text-text-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-primary/15 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary"
                      type="file"
                      onChange={(e) => setOpenvcFile(e.target.files?.[0] ?? null)}
                    />
                  </Field>
                  <Field label="Funds to scan">
                    <input
                      className="w-full min-w-[120px] rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                      type="number"
                      min={1}
                      max={5000}
                      value={openvcLimit}
                      onChange={(e) => setOpenvcLimit(e.target.value)}
                    />
                  </Field>
                  <button
                    type="button"
                    disabled={openvcBusy || !openvcFile || !status.apollo_configured}
                    className="h-10 shrink-0 rounded-lg border border-border-soft px-4 text-sm font-medium text-text-secondary disabled:opacity-40"
                    onClick={() => void runOpenvcImport(true)}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    disabled={openvcBusy || !openvcFile || !status.apollo_configured}
                    className="h-10 shrink-0 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-40"
                    onClick={() => {
                      setConfirm({
                        title: "Import OpenVC funds?",
                        body: `Scan up to ${openvcLimit || 2545} funds from this CSV and add partner emails to your leads list? This runs in the background and can take a while.`,
                        confirmLabel: "Import CSV",
                        action: () => void runOpenvcImport(false),
                      });
                    }}
                  >
                    Import CSV
                  </button>
                </div>
                {openvcResult ? (
                  <p className="mt-3 text-sm text-text-secondary">
                    {openvcResult.queued
                      ? `Import queued for ${openvcResult.funds_in_csv ?? "?"} funds. Refresh in a few minutes to see new leads.`
                      : `Preview: scanned ${openvcResult.funds_scanned ?? 0}, would add ${openvcResult.added ?? 0}.`}
                  </p>
                ) : null}
              </div>

              <ApolloScrapePresets
                limit={Number(apolloLimit) || 100}
                disabled={apolloBusy || !status.apollo_configured}
                onPreview={(mode) => void runApollo(true, mode)}
                onScrapeRequest={(preset: ScrapePreset) => {
                  setConfirm({
                    title: preset.confirmTitle,
                    body: preset.confirmBody(Number(apolloLimit) || 100),
                    confirmLabel: "Scrape & add",
                    action: () => void runApollo(false, preset.id),
                  });
                }}
              />

              <div className="mt-6 rounded-xl border border-border-soft bg-surface-elevated/30 p-4">
                <h3 className="text-sm font-semibold text-text-primary">Search by name</h3>
                <p className="mt-1 text-xs text-text-muted">
                  One person per line:{" "}
                  <code className="text-[11px]">Name | Company | Title</code>
                </p>
                <textarea
                  className="mt-3 min-h-[160px] w-full rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-xs text-text-primary outline-none focus:border-primary/50"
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
                  {(
                    [
                      ["foundersuite_saas_full", "+ Foundersuite full team"],
                      ["signalfire_full", "+ SignalFire full team"],
                      ["776_full", "+ 776 full team"],
                      ["forerunner_full", "+ Forerunner full team"],
                      ["lerer_full", "+ Lerer Hippeau full team"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className="rounded-full border border-border-soft px-2.5 py-1 text-[11px] font-medium text-text-muted hover:text-text-secondary"
                      onClick={() =>
                        setNamedTargets((current) =>
                          mergeNamedTargetLines(
                            current,
                            NAMED_TARGET_PRESETS.find((p) => p.id === id)!.lines,
                          ),
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-text-muted">
                  {countNamedTargetLines(namedTargets)} people · preset replaces list, + appends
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
                <ApolloResultSummary result={apolloResult} />
              ) : null}
            </FlowStep>

            <FlowStep
              step={2}
              title="The update email"
              description={
                <>
                  The $500K-commitment raise update. Rotates between{" "}
                  {VC_OUTREACH_SENDERS.map((sender, index) => (
                    <span key={sender}>
                      {index > 0 ? (index === VC_OUTREACH_SENDERS.length - 1 ? " and " : ", ") : null}
                      <code className="text-xs">{sender}</code>
                    </span>
                  ))}
                  ; replies go to <code className="text-xs">arjun@fitfo.app</code>. No CC
                  or BCC. Subject includes the recipient&apos;s first name so Gmail does
                  not thread different investors together.
                </>
              }
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Reply-to">
                  <input
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
                    type="email"
                    value={replyTo}
                    onChange={(e) => setReplyTo(e.target.value)}
                  />
                </Field>
              </div>

              <p className="mt-4 text-sm font-medium text-text-secondary">
                Subject: <span className="text-text-primary">{preview.subject}</span>
              </p>

              <div className="mt-4 overflow-hidden rounded-xl border border-border bg-[#0a0a0a]">
                <iframe
                  title="Email preview"
                  className="h-[420px] w-full border-0 bg-white"
                  srcDoc={preview.html}
                />
              </div>
            </FlowStep>

            <FlowStep
              step={3}
              title="Send"
              description="Deliverability-first batching: warm leads first, spread across firms and senders, 45–90s between sends, daily cap split across inboxes."
            >
              {status?.cancel_requested ? (
                <p className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                  Stop requested — the current batch will halt after the in-flight email
                  finishes.
                </p>
              ) : null}
              {sendPlan ? (
                <div className="rounded-xl border border-border-soft bg-surface-elevated/40 px-4 py-3 text-sm text-text-secondary">
                  <p className="font-medium text-text-primary">Today&apos;s send quota</p>
                  <p className="mt-1">
                    {sendPlan.sent_today} / {sendPlan.daily_cap} sent today ·{" "}
                    <span className="text-primary">{sendPlan.remaining_today} remaining</span>
                  </p>
                  <p className="mt-2 text-xs text-text-muted">
                    Next batch: up to {plannedBatchSize} emails (~
                    {Math.round(((sendPlan.min_delay_sec + sendPlan.max_delay_sec) / 2) * Math.max(0, plannedBatchSize - 1) / 60)}{" "}
                    min in background). Order: warm → micro → creator → brand; never
                    back-to-back at the same firm; alternates Arjun / Nirv senders.
                  </p>
                  {sendPlan.senders?.length ? (
                    <ul className="mt-2 space-y-1 text-xs text-text-muted">
                      {sendPlan.senders.map((sender) => (
                        <li key={sender.from_email}>
                          <code className="text-[11px]">{sender.from_email}</code>:{" "}
                          {sender.sent_today} / {sender.daily_cap} today ·{" "}
                          {sender.remaining_today} left
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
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

              <div className="mt-5 flex flex-wrap items-end gap-3">
                <Field label="Batch size (optional)">
                  <input
                    className="h-10 w-full min-w-[120px] rounded-xl border border-border bg-surface px-3 text-sm text-text-primary outline-none focus:border-primary/50"
                    type="number"
                    min={1}
                    max={sendPlan?.batch_cap ?? 25}
                    placeholder={`Default ${sendPlan?.batch_cap ?? 25}`}
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                  />
                </Field>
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
                  Preview count
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    !status.resend_configured ||
                    plannedBatchSize === 0 ||
                    status.pending_count === 0 ||
                    apiTemplateStale
                  }
                  className="h-10 rounded-lg bg-primary px-5 text-sm font-semibold text-black disabled:opacity-40"
                  onClick={() => {
                    const segLabel = sendSegment
                      ? `the ${SEGMENT_LABELS[sendSegment] ?? sendSegment} segment`
                      : "all segments (warm → brand order)";
                    setConfirm({
                      title: "Send today's batch?",
                      body: `Send ${plannedBatchSize} investor emails in ${segLabel}? Sends run in the background with 45–90s spacing (~${Math.round(((sendPlan?.min_delay_sec ?? 45) + (sendPlan?.max_delay_sec ?? 90)) / 2 * Math.max(0, plannedBatchSize - 1) / 60)} min total). Daily cap: ${sendPlan?.daily_cap ?? 100}/day.`,
                      confirmLabel: `Send ${plannedBatchSize}`,
                      variant: "danger",
                      action: () => void post("send", false),
                    });
                  }}
                >
                  {plannedBatchSize > 0
                    ? `Send batch (${plannedBatchSize})`
                    : "Daily cap reached"}
                </button>
                <button
                  type="button"
                  disabled={busy || (!result?.queued && !status?.cancel_requested)}
                  className="h-10 rounded-lg border border-red-500/40 px-4 text-sm font-medium text-red-300 disabled:opacity-40"
                  onClick={() => {
                    setConfirm({
                      title: "Stop background send?",
                      body: "Halts the current batch after the email in flight finishes. Already-sent messages cannot be recalled.",
                      confirmLabel: "Stop batch",
                      variant: "danger",
                      action: () => void cancelSend(),
                    });
                  }}
                >
                  Stop batch
                </button>
              </div>

              {result ? (
                <p className="mt-4 rounded-lg bg-surface-elevated/50 px-3 py-2 text-sm text-text-secondary">
                  {result.queued ? (
                    <>
                      Queued {result.planned ?? result.candidates} emails — sending in background
                      {result.estimated_minutes
                        ? ` (~${result.estimated_minutes} min with pacing)`
                        : ""}
                      .
                    </>
                  ) : result.dry_run ? (
                    <>
                      Preview: would send {result.planned ?? result.candidates} now
                      {result.deferred
                        ? ` · ${result.deferred} deferred (daily cap / already sent)`
                        : ""}
                      .
                    </>
                  ) : (
                    <>
                      Sent {result.sent}, failed {result.failed}
                      {result.deferred ? ` · ${result.deferred} still queued for later` : ""}.
                    </>
                  )}
                </p>
              ) : null}
            </FlowStep>

            <FlowStep
              step={4}
              title="All leads"
              description="Your full investor list — update status, follow-ups, and notes as replies come in."
              last
            >
              <PipelineSection refreshKey={pipelineRefreshKey} />
            </FlowStep>
          </div>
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
  "w-full rounded-lg border border-border bg-surface px-2 py-1.5 text-xs text-text-primary outline-none focus:border-primary/50";

type ContactSavePayload = Partial<PipelineContact> & { new_email?: string; create?: boolean };

function EditableTextCell({
  value,
  placeholder,
  className = "",
  onSave,
}: {
  value: string;
  placeholder?: string;
  className?: string;
  onSave: (value: string) => void | Promise<void>;
}) {
  return (
    <input
      className={`${INPUT_SM} ${className}`}
      defaultValue={value}
      placeholder={placeholder}
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next !== (value || "").trim()) {
          void onSave(next);
        }
      }}
    />
  );
}

function FlowStep({
  step,
  title,
  description,
  children,
  last = false,
}: {
  step: number;
  title: string;
  description: ReactNode;
  children: ReactNode;
  last?: boolean;
}) {
  return (
    <section
      className={`px-4 py-6 sm:px-6 sm:py-7 ${last ? "" : "border-b border-border-soft"}`}
    >
      <div className="flex gap-4">
        <div className="flex shrink-0 flex-col items-center pt-0.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 font-display text-sm font-bold text-primary">
            {step}
          </span>
          {!last ? (
            <span className="mt-2 hidden w-px flex-1 bg-border-soft sm:block" aria-hidden />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold text-text-primary">{title}</h2>
          <p className="mt-1 text-sm text-text-muted">{description}</p>
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </section>
  );
}

function ApolloResultSummary({ result }: { result: ApolloImportResult }) {
  if (result.queued) {
    const segmentLabel = result.segment ? SEGMENT_LABELS[result.segment] ?? result.segment : null;
    return (
      <div className="mt-4 rounded-lg border border-primary/30 bg-primary/10 px-3 py-3 text-sm text-primary">
        Apollo import queued
        {segmentLabel ? ` for ${segmentLabel}` : ""}
        {result.limit ? ` (up to ${result.limit} leads)` : ""}. It runs in the background; refresh
        the page in about a minute to see new leads.
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-2 rounded-lg bg-surface-elevated/50 px-3 py-3 text-sm text-text-secondary">
      <p>
        {result.dry_run ? "Preview" : "Added"}: {result.dry_run ? "would add" : "added"}{" "}
        {result.added} leads ({result.enriched} with email, {result.skipped_existing} already in
        list
        {result.skipped_invalid ? `, ${result.skipped_invalid} invalid` : ""}
        {result.cached ? `, ${result.cached} from cache` : ""}
        ).
        {result.mode === "named" ? (
          <>
            {" "}
            Matched {result.targets_matched ?? 0} of {result.targets_requested ?? 0} names.
          </>
        ) : result.mode === "priority" || result.mode === "saas_funds" ? (
          <>
            {" "}
            Scanned {result.jobs_scanned ?? 0}{" "}
            {result.mode === "saas_funds" ? "SaaS fund" : "priority target"}
            {(result.jobs_scanned ?? 0) === 1 ? "" : "s"}.
          </>
        ) : (
          <>
            {" "}
            Apollo pages {result.start_page}
            {result.end_page !== result.start_page ? `–${result.end_page}` : ""}
            {result.dry_run
              ? ` · next import starts at page ${result.next_page}`
              : ` · next run starts at page ${result.next_page}`}
            .
          </>
        )}
      </p>
      {result.unmatched_targets?.length ? (
        <p className="text-amber-300">No match: {result.unmatched_targets.join("; ")}</p>
      ) : null}
      {result.sample?.length ? (
        <ul className="list-inside list-disc text-text-muted">
          {result.sample.slice(0, 10).map((row) => (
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
  );
}

function PipelineSection({ refreshKey }: { refreshKey: number }) {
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
  }, [loadContacts, refreshKey]);

  const saveContact = useCallback(
    async (email: string, updates: ContactSavePayload) => {
      setContacts((prev) =>
        prev.map((c) => {
          if (c.email !== email) return c;
          const next = { ...c, ...updates };
          if (updates.new_email) next.email = updates.new_email;
          return next;
        }),
      );
      setSavingEmail(updates.new_email || email);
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
        const json = (await res.json()) as { contact?: PipelineContact };
        if (json.contact) {
          setContacts((prev) => {
            const withoutOld = prev.filter(
              (c) => c.email !== email && c.email !== json.contact?.email,
            );
            return [...withoutOld, json.contact as PipelineContact];
          });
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

  const deleteContactRow = useCallback(
    async (email: string) => {
      if (!window.confirm(`Remove ${email} from the pipeline?`)) return;
      setSavingEmail(email);
      try {
        const res = await fetch(
          `${API}?action=contacts&email=${encodeURIComponent(email)}`,
          { method: "DELETE" },
        );
        if (!res.ok) {
          const json = (await res.json()) as { detail?: string };
          throw new Error(json.detail || `Delete failed (${res.status}).`);
        }
        setContacts((prev) => prev.filter((c) => c.email !== email));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Delete failed.");
      } finally {
        setSavingEmail(null);
      }
    },
    [],
  );

  const addContactRow = useCallback(async () => {
    const email = window.prompt("Email address for the new investor?");
    if (!email?.trim()) return;
    const firstName = window.prompt("First name (optional)?")?.trim() || "there";
    await saveContact(email.trim(), {
      create: true,
      first_name: firstName,
      investor_name: firstName,
      fund_name: "",
      segment: "micro_fund",
      status: "not_contacted",
    });
  }, [saveContact]);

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
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          {visible.length} of {contacts.length} investors
          {committedUsd > 0
            ? ` · $${committedUsd.toLocaleString("en-US")} committed/wired`
            : ""}
        </p>
        <button
          type="button"
          disabled={loading}
          className="h-9 rounded-lg border border-border-soft px-3 text-xs font-medium text-text-secondary disabled:opacity-40"
          onClick={() => void loadContacts()}
        >
          Refresh
        </button>
        <button
          type="button"
          disabled={loading}
          className="h-9 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary disabled:opacity-40"
          onClick={() => void addContactRow()}
        >
          Add investor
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
        <p className="mt-4 text-sm text-text-muted">Loading leads…</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[1200px] border-collapse text-left text-xs">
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
                <th className="px-3 py-2 w-10" />
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => {
                const displayName = c.investor_name || c.first_name || "";
                return (
                <tr
                  key={c.email}
                  className={`border-b border-border/60 align-top ${
                    savingEmail === c.email ? "opacity-60" : ""
                  }`}
                >
                  <td className="px-3 py-2">
                    <EditableTextCell
                      value={displayName}
                      placeholder="Name"
                      onSave={(value) =>
                        saveContact(c.email, {
                          first_name: value || "there",
                          investor_name: value,
                        })
                      }
                    />
                    <EditableTextCell
                      value={c.title || ""}
                      placeholder="Title"
                      className="mt-1 text-text-muted"
                      onSave={(value) => saveContact(c.email, { title: value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <EditableTextCell
                      value={c.fund_name || ""}
                      placeholder="Fund"
                      onSave={(value) => saveContact(c.email, { fund_name: value })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <EditableTextCell
                      value={c.email}
                      placeholder="email@fund.com"
                      onSave={(value) => {
                        const next = value.trim().toLowerCase();
                        if (!next || next === c.email) return;
                        void saveContact(c.email, { new_email: next });
                      }}
                    />
                  </td>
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
                  <td className="px-3 py-2">
                    <input
                      type="date"
                      className={INPUT_SM}
                      value={c.last_touch || ""}
                      onChange={(e) =>
                        void saveContact(c.email, { last_touch: e.target.value })
                      }
                    />
                  </td>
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
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="rounded px-1.5 py-1 text-text-muted hover:bg-red-500/10 hover:text-red-300"
                      title="Remove investor"
                      onClick={() => void deleteContactRow(c.email)}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              )})}
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-text-muted">
                    No investors match the current filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </>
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
