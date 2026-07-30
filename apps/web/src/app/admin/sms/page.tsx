"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";
import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";

const SMS_API = "/api/admin/sms";

// Mirrors _GSM_CHARS in apps/api/app/services/sms_marketing.py — the backend
// estimate_segments() is the source of truth; this only powers live feedback.
const GSM_CHARS = new Set(
  (
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑܧ¿abcdefghijklmnopqrstuvwxyzäöñüà" +
    "^{}\\[~]|€"
  ).split(""),
);

const COST_PER_SEGMENT_USD = 0.008;

const AUDIENCES: { key: string; label: string; hint: string }[] = [
  { key: "everyone", label: "Everyone", hint: "All opted-in users + leads" },
  { key: "paid", label: "Paid", hint: "Active or trialing subscription" },
  { key: "unpaid", label: "Unpaid", hint: "Signed up, never paid or churned" },
  { key: "leads", label: "Leads", hint: "Presale/waitlist phones, no account" },
];

interface SmsConfig {
  telnyx_configured: boolean;
  from_number: string | null;
  messaging_profile_set: boolean;
  webhook_public_key_set: boolean;
  tables_ready: boolean;
  send_rate_per_sec: string;
  allowed_prefixes: string;
  autoreply_enabled: boolean;
}

interface BlastSummary {
  batch_key: string;
  audience: string;
  recipients: number;
  segments_per_message: number;
  estimated_cost_usd: number;
  dry_run: boolean;
}

interface BatchStatus {
  batch_key: string;
  total: number;
  by_status: Record<string, number>;
}

interface BatchRow {
  batch_key: string;
  body: string;
  first_created_at: string | null;
  last_updated_at: string | null;
  total: number;
  by_status: Record<string, number>;
}

interface SendLogRow {
  phone: string;
  user_id: string | null;
  status: string;
  telnyx_message_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface OptOutRow {
  phone: string;
  opted_out_at: string;
  source: string;
  last_message: string | null;
}

interface InboundRow {
  phone: string;
  to_number: string | null;
  body: string | null;
  keyword: string | null;
  received_at: string;
}

function estimateSegments(body: string): number {
  if (!body) return 0;
  const chars = Array.from(body);
  const isGsm = chars.every((ch) => GSM_CHARS.has(ch));
  if (isGsm) return body.length <= 160 ? 1 : Math.ceil(body.length / 153);
  return chars.length <= 70 ? 1 : Math.ceil(chars.length / 67);
}

function nonGsmChars(body: string): string[] {
  const seen = new Set<string>();
  for (const ch of Array.from(body)) {
    if (!GSM_CHARS.has(ch)) seen.add(ch);
    if (seen.size >= 6) break;
  }
  return Array.from(seen);
}

function etHourNow(): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
}

function insideSendWindow(): boolean {
  const hour = etHourNow();
  return hour >= 14 && hour < 20;
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function fmtUsd(value: number): string {
  return value.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${SMS_API}${path}`, { cache: "no-store", ...init });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON error body — fall through to the status-based message
  }
  if (!res.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String((json as { detail: unknown }).detail)
        : null;
    throw new Error(
      detail ||
        (res.status === 401
          ? "Admin login required."
          : `Request failed (${res.status}).`),
    );
  }
  return json as T;
}

const STATUS_STYLES: Record<string, { chip: string; bar: string; label: string }> = {
  queued: {
    chip: "bg-surface text-text-muted border border-border-soft",
    bar: "bg-zinc-500",
    label: "queued",
  },
  sent: {
    chip: "bg-sky-500/15 text-sky-300",
    bar: "bg-sky-500",
    label: "sent",
  },
  delivered: {
    chip: "bg-emerald-500/15 text-emerald-300",
    bar: "bg-emerald-500",
    label: "delivered",
  },
  failed: {
    chip: "bg-red-500/15 text-red-300",
    bar: "bg-red-500",
    label: "failed",
  },
  skipped: {
    chip: "bg-amber-500/15 text-amber-300",
    bar: "bg-amber-500",
    label: "skipped",
  },
};

function statusStyle(status: string) {
  return (
    STATUS_STYLES[status] ?? {
      chip: "bg-surface text-text-muted border border-border-soft",
      bar: "bg-zinc-500",
      label: status,
    }
  );
}

function StatusChips({ byStatus }: { byStatus: Record<string, number> }) {
  const entries = Object.entries(byStatus).filter(([, count]) => count > 0);
  if (entries.length === 0) {
    return <span className="text-xs text-text-muted">no rows</span>;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {entries.map(([status, count]) => {
        const style = statusStyle(status);
        return (
          <span
            key={status}
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${style.chip}`}
          >
            {count.toLocaleString()} {style.label}
          </span>
        );
      })}
    </span>
  );
}

function KeywordChip({ keyword }: { keyword: string | null }) {
  if (!keyword) {
    return (
      <span className="rounded-full border border-border-soft px-2 py-0.5 text-[11px] text-text-muted">
        reply
      </span>
    );
  }
  const styles: Record<string, string> = {
    stop: "bg-red-500/15 text-red-300",
    start: "bg-emerald-500/15 text-emerald-300",
    help: "bg-amber-500/15 text-amber-300",
  };
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${styles[keyword] ?? "bg-surface text-text-muted"}`}
    >
      {keyword}
    </span>
  );
}

function SetupDot({ ok }: { ok: boolean }) {
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`}
    />
  );
}

export default function AdminSmsPage() {
  // --- setup / config ---
  const [config, setConfig] = useState<SmsConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  // --- audiences ---
  const [audienceCounts, setAudienceCounts] = useState<Record<string, number> | null>(null);
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(true);

  // --- compose ---
  const [audience, setAudience] = useState("everyone");
  const [body, setBody] = useState("");
  const [batchKey, setBatchKey] = useState("");
  const [canaryLimit, setCanaryLimit] = useState("10");
  const [composeBusy, setComposeBusy] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState<BlastSummary | null>(null);
  const [dryRunSnapshot, setDryRunSnapshot] = useState<string>("");
  const [confirmCanary, setConfirmCanary] = useState(false);
  const [confirmBlast, setConfirmBlast] = useState(false);
  const [blastTyped, setBlastTyped] = useState("");

  // --- active batch status ---
  const [activeBatch, setActiveBatch] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<BatchStatus | null>(null);
  const [failures, setFailures] = useState<SendLogRow[]>([]);
  const pollTicks = useRef(0);

  // --- recent batches ---
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [batchesError, setBatchesError] = useState<string | null>(null);
  const [batchesLoading, setBatchesLoading] = useState(true);

  // --- test send ---
  const [testPhone, setTestPhone] = useState("");
  const [testBody, setTestBody] = useState(
    "FitFo: test message from the admin dashboard. Reply STOP to opt out.",
  );
  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [confirmTest, setConfirmTest] = useState(false);

  // --- opt-outs ---
  const [optOuts, setOptOuts] = useState<OptOutRow[]>([]);
  const [optOutTotal, setOptOutTotal] = useState(0);
  const [optOutSearch, setOptOutSearch] = useState("");
  const [optOutAdd, setOptOutAdd] = useState("");
  const [optOutBusy, setOptOutBusy] = useState(false);
  const [optOutError, setOptOutError] = useState<string | null>(null);
  const [confirmRemoveOptOut, setConfirmRemoveOptOut] = useState<string | null>(null);

  // --- inbound ---
  const [inbound, setInbound] = useState<InboundRow[]>([]);
  const [inboundTotal, setInboundTotal] = useState(0);
  const [inboundError, setInboundError] = useState<string | null>(null);

  const segments = useMemo(() => estimateSegments(body), [body]);
  const unicodeOffenders = useMemo(() => nonGsmChars(body), [body]);
  const bodyChars = Array.from(body).length;
  const inWindow = insideSendWindow();

  const recipientsForAudience = audienceCounts?.[audience] ?? null;
  const estCost =
    recipientsForAudience !== null && segments > 0
      ? recipientsForAudience * segments * COST_PER_SEGMENT_USD
      : null;

  // Full blast unlocks only after a dry run of exactly this audience+body.
  const composeSnapshot = `${audience} ${body}`;
  const dryRunFresh = dryRun !== null && dryRunSnapshot === composeSnapshot;

  const loadConfig = useCallback(async () => {
    try {
      setConfig(await api<SmsConfig>("/config"));
      setConfigError(null);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Failed to load config.");
    }
  }, []);

  const loadAudiences = useCallback(async () => {
    setAudienceLoading(true);
    try {
      const json = await api<{ audiences: Record<string, number> }>("/audiences");
      setAudienceCounts(json.audiences);
      setAudienceError(null);
    } catch (err) {
      setAudienceError(
        err instanceof Error ? err.message : "Failed to load audiences.",
      );
    } finally {
      setAudienceLoading(false);
    }
  }, []);

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true);
    try {
      const json = await api<{ batches: BatchRow[] }>("/batches?limit=15");
      setBatches(json.batches);
      setBatchesError(null);
    } catch (err) {
      setBatchesError(err instanceof Error ? err.message : "Failed to load batches.");
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  const loadOptOuts = useCallback(
    async (search: string) => {
      try {
        const params = new URLSearchParams({ limit: "50" });
        if (search.trim()) params.set("search", search.trim());
        const json = await api<{ total: number; rows: OptOutRow[] }>(
          `/opt-outs?${params}`,
        );
        setOptOuts(json.rows);
        setOptOutTotal(json.total);
        setOptOutError(null);
      } catch (err) {
        setOptOutError(
          err instanceof Error ? err.message : "Failed to load opt-outs.",
        );
      }
    },
    [],
  );

  const loadInbound = useCallback(async () => {
    try {
      const json = await api<{ total: number; rows: InboundRow[] }>(
        "/inbound?limit=50",
      );
      setInbound(json.rows);
      setInboundTotal(json.total);
      setInboundError(null);
    } catch (err) {
      setInboundError(err instanceof Error ? err.message : "Failed to load inbound.");
    }
  }, []);

  const refreshBatchStatus = useCallback(async (key: string) => {
    try {
      const status = await api<BatchStatus>(`/blast/${encodeURIComponent(key)}`);
      setBatchStatus(status);
      if ((status.by_status.failed ?? 0) > 0) {
        const json = await api<{ total: number; rows: SendLogRow[] }>(
          `/send-log?${new URLSearchParams({ batch_key: key, status: "failed", limit: "20" })}`,
        );
        setFailures(json.rows);
      } else {
        setFailures([]);
      }
    } catch {
      // transient poll failure — keep last status
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadAudiences();
    void loadBatches();
    void loadOptOuts("");
    void loadInbound();
  }, [loadConfig, loadAudiences, loadBatches, loadOptOuts, loadInbound]);

  // Poll the active batch while it still has queued rows (sender runs ~1 msg/s
  // in an API background task). Give a fresh batch a few ticks to appear.
  useEffect(() => {
    if (!activeBatch) return;
    pollTicks.current = 0;
    setBatchStatus(null);
    setFailures([]);
    void refreshBatchStatus(activeBatch);
    const timer = setInterval(() => {
      pollTicks.current += 1;
      if (pollTicks.current > 600) {
        clearInterval(timer);
        return;
      }
      void refreshBatchStatus(activeBatch);
    }, 3000);
    return () => clearInterval(timer);
  }, [activeBatch, refreshBatchStatus]);

  // Stop the interval doing real work once nothing is queued anymore.
  const activeQueued = batchStatus?.by_status.queued ?? 0;
  useEffect(() => {
    if (activeBatch && batchStatus && activeQueued === 0 && pollTicks.current > 3) {
      pollTicks.current = 601; // parks the poller; manual refresh still works
    }
  }, [activeBatch, batchStatus, activeQueued]);

  const runBlast = useCallback(
    async (opts: { dryRun: boolean; limit?: number }) => {
      setComposeBusy(true);
      setComposeError(null);
      try {
        const payload: Record<string, unknown> = {
          audience,
          body: body.trim(),
          dry_run: opts.dryRun,
        };
        if (opts.limit !== undefined) payload.limit = opts.limit;
        if (batchKey.trim()) payload.batch_key = batchKey.trim();
        const json = await api<BlastSummary & { queued?: boolean; batch_key: string }>(
          "/blast",
          { method: "POST", body: JSON.stringify(payload) },
        );
        if (opts.dryRun) {
          setDryRun(json);
          setDryRunSnapshot(composeSnapshot);
        } else {
          setDryRun(null);
          setActiveBatch(json.batch_key);
          void loadBatches();
        }
        return true;
      } catch (err) {
        setComposeError(err instanceof Error ? err.message : "Request failed.");
        return false;
      } finally {
        setComposeBusy(false);
      }
    },
    [audience, body, batchKey, composeSnapshot, loadBatches],
  );

  const submitTestSend = useCallback(async () => {
    setTestBusy(true);
    setTestError(null);
    setTestResult(null);
    try {
      const json = await api<{
        sent: boolean;
        telnyx_message_id: string | null;
        phone: string;
      }>("/test-send", {
        method: "POST",
        body: JSON.stringify({ phone: testPhone.trim(), body: testBody.trim() }),
      });
      setTestResult(
        `Sent to ${json.phone}${json.telnyx_message_id ? ` — ${json.telnyx_message_id}` : ""}`,
      );
      setConfirmTest(false);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Test send failed.");
      setConfirmTest(false);
    } finally {
      setTestBusy(false);
    }
  }, [testPhone, testBody]);

  const addOptOut = useCallback(async () => {
    if (!optOutAdd.trim()) return;
    setOptOutBusy(true);
    setOptOutError(null);
    try {
      await api("/opt-outs", {
        method: "POST",
        body: JSON.stringify({ phone: optOutAdd.trim() }),
      });
      setOptOutAdd("");
      await loadOptOuts(optOutSearch);
    } catch (err) {
      setOptOutError(err instanceof Error ? err.message : "Failed to add opt-out.");
    } finally {
      setOptOutBusy(false);
    }
  }, [optOutAdd, optOutSearch, loadOptOuts]);

  const removeOptOut = useCallback(async () => {
    if (!confirmRemoveOptOut) return;
    setOptOutBusy(true);
    setOptOutError(null);
    try {
      await api(`/opt-outs?phone=${encodeURIComponent(confirmRemoveOptOut)}`, {
        method: "DELETE",
      });
      setConfirmRemoveOptOut(null);
      await loadOptOuts(optOutSearch);
    } catch (err) {
      setOptOutError(err instanceof Error ? err.message : "Failed to remove opt-out.");
      setConfirmRemoveOptOut(null);
    } finally {
      setOptOutBusy(false);
    }
  }, [confirmRemoveOptOut, optOutSearch, loadOptOuts]);

  const canaryCount = Math.max(1, Number.parseInt(canaryLimit, 10) || 1);
  const composeReady = body.trim().length > 0 && !composeBusy;
  const batchKeyValid =
    batchKey.trim() === "" || /^[A-Za-z0-9._-]{1,120}$/.test(batchKey.trim());

  const inputClass =
    "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60";
  const cardClass = "rounded-2xl border border-border bg-surface p-4 sm:p-5";
  const cardTitleClass = "font-display text-lg font-bold text-text-primary";
  const ghostButtonClass =
    "rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40";

  return (
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader
        title="SMS"
        description={
          <>
            Telnyx 10DLC campaigns from{" "}
            <span className="font-medium text-text-primary">
              {config?.from_number ?? "+1 (914) 340-7889"}
            </span>
            . Dry runs are free and send nothing; live sends cost ~$8.50 per
            1,000 single-segment messages.
          </>
        }
        actions={
          <span
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              inWindow
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {inWindow ? "Inside" : "Outside"} the 2–8pm ET send window
          </span>
        }
      />

      {/* Setup status */}
      <section className={`${cardClass} mt-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={cardTitleClass}>Setup</h2>
          <button type="button" onClick={() => void loadConfig()} className={ghostButtonClass}>
            Refresh
          </button>
        </div>
        {configError ? (
          <p className="mt-3 text-sm text-red-400">{configError}</p>
        ) : !config ? (
          <p className="mt-3 text-sm text-text-muted">Loading…</p>
        ) : (
          <>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.telnyx_configured} />
                Telnyx API key + sender
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.messaging_profile_set} />
                Messaging profile pinned
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.webhook_public_key_set} />
                Webhook signature key
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.tables_ready} />
                Database tables (migration 166)
              </span>
            </div>
            <p className="mt-3 text-xs text-text-muted">
              Send rate {config.send_rate_per_sec}/sec · allowed prefixes{" "}
              {config.allowed_prefixes} · STOP/START/HELP auto-replies{" "}
              {config.autoreply_enabled ? "on" : "off"}
            </p>
            {!config.telnyx_configured ? (
              <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                Sends will fail until TELNYX_API_KEY and TELNYX_FROM_NUMBER are
                set in the API server env. Dry runs and audience counts work
                without them.
              </p>
            ) : null}
          </>
        )}
      </section>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        {/* Left column */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-3">
          {/* Compose */}
          <section className={cardClass}>
            <h2 className={cardTitleClass}>New campaign</h2>
            <p className="mt-1 text-xs text-text-muted">
              Ship sequence: dry run → canary → full blast. Full blast unlocks
              after a dry run of the exact message.
            </p>

            <div className="mt-4 flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">Audience</span>
                  <select
                    value={audience}
                    onChange={(e) => setAudience(e.target.value)}
                    className={inputClass}
                  >
                    {AUDIENCES.map((a) => (
                      <option key={a.key} value={a.key}>
                        {a.label}
                        {audienceCounts
                          ? ` — ${(audienceCounts[a.key] ?? 0).toLocaleString()} recipients`
                          : ""}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-text-muted">
                    {AUDIENCES.find((a) => a.key === audience)?.hint}
                    {audienceLoading ? " · counting recipients…" : ""}
                  </span>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Batch key (optional)
                  </span>
                  <input
                    type="text"
                    value={batchKey}
                    onChange={(e) => setBatchKey(e.target.value)}
                    placeholder="auto — e.g. promo-2026-08-01"
                    className={inputClass}
                  />
                  <span className="text-[11px] text-text-muted">
                    Re-using a key resumes it idempotently — nobody gets
                    double-texted.
                  </span>
                </label>
              </div>
              {!batchKeyValid ? (
                <p className="text-xs text-red-400">
                  Batch key must be letters, digits, dot, dash, or underscore.
                </p>
              ) : null}
              {audienceError ? (
                <p className="text-xs text-red-400">{audienceError}</p>
              ) : null}

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-text-secondary">Message</span>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={4}
                  maxLength={1000}
                  placeholder="FitFo: … Reply STOP to opt out."
                  className={`${inputClass} resize-y`}
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {!body.startsWith("FitFo") ? (
                  <button
                    type="button"
                    onClick={() => setBody((b) => `FitFo: ${b}`)}
                    className={ghostButtonClass}
                  >
                    + “FitFo:” prefix
                  </button>
                ) : null}
                {!/stop/i.test(body) ? (
                  <button
                    type="button"
                    onClick={() =>
                      setBody((b) => `${b.trimEnd()} Reply STOP to opt out.`)
                    }
                    className={ghostButtonClass}
                  >
                    + STOP opt-out line
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
                <span>
                  {bodyChars} chars · {segments} segment{segments === 1 ? "" : "s"}
                  /message
                </span>
                {recipientsForAudience !== null ? (
                  <span>
                    ~{recipientsForAudience.toLocaleString()} recipients
                    {estCost !== null ? ` · est ${fmtUsd(estCost)}` : ""}
                  </span>
                ) : null}
                {unicodeOffenders.length > 0 ? (
                  <span className="text-amber-300">
                    Unicode ({unicodeOffenders.join(" ")}) — 70-char segments,
                    higher cost. Use plain quotes/no emoji to stay GSM.
                  </span>
                ) : null}
              </div>

              {(!/stop/i.test(body) || !body.startsWith("FitFo")) && body.trim() ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  Marketing sends should open with the FitFo name and include a
                  STOP reminder (carrier + TCPA hygiene).
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 border-t border-border-soft pt-3">
                <button
                  type="button"
                  disabled={!composeReady || !batchKeyValid}
                  onClick={() => void runBlast({ dryRun: true })}
                  className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
                >
                  {composeBusy ? "…" : "Dry run (free, sends nothing)"}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!composeReady || !batchKeyValid}
                    onClick={() => setConfirmCanary(true)}
                    className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-300 disabled:opacity-40"
                  >
                    Send canary
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={canaryLimit}
                    onChange={(e) => setCanaryLimit(e.target.value)}
                    aria-label="Canary size"
                    className="w-16 rounded-lg border border-border bg-surface px-2 py-2 text-xs text-text-primary outline-none focus:border-primary/50"
                  />
                </div>
                <button
                  type="button"
                  disabled={!composeReady || !batchKeyValid || !dryRunFresh}
                  onClick={() => {
                    setBlastTyped("");
                    setConfirmBlast(true);
                  }}
                  title={dryRunFresh ? undefined : "Run a dry run of this exact message first"}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Send full blast…
                </button>
              </div>

              {composeError ? (
                <p className="text-sm text-red-400">{composeError}</p>
              ) : null}

              {dryRun ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                  <p className="font-semibold">
                    Dry run — nothing was sent.
                  </p>
                  <p className="mt-1 text-emerald-200/90">
                    {dryRun.recipients.toLocaleString()} recipients ·{" "}
                    {dryRun.segments_per_message} segment
                    {dryRun.segments_per_message === 1 ? "" : "s"}/message · est{" "}
                    {fmtUsd(dryRun.estimated_cost_usd)}
                  </p>
                  {!dryRunFresh ? (
                    <p className="mt-1 text-xs text-amber-300">
                      Message or audience changed since this dry run — run it
                      again to unlock the full blast.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          {/* Active batch status */}
          {activeBatch ? (
            <section className={cardClass}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className={cardTitleClass}>
                  Batch{" "}
                  <span className="font-mono text-sm text-text-secondary">
                    {activeBatch}
                  </span>
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshBatchStatus(activeBatch)}
                    className={ghostButtonClass}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBatch(null);
                      setBatchStatus(null);
                      setFailures([]);
                    }}
                    className={ghostButtonClass}
                  >
                    Close
                  </button>
                </div>
              </div>

              {!batchStatus || batchStatus.total === 0 ? (
                <p className="mt-3 text-sm text-text-muted">
                  Waiting for rows… (the sender queues them, then works at ~
                  {config?.send_rate_per_sec ?? "1"}/sec)
                </p>
              ) : (
                <>
                  <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-border-soft">
                    {(["delivered", "sent", "failed", "skipped", "queued"] as const).map(
                      (status) => {
                        const count = batchStatus.by_status[status] ?? 0;
                        if (count === 0) return null;
                        return (
                          <div
                            key={status}
                            className={statusStyle(status).bar}
                            style={{
                              width: `${(count / batchStatus.total) * 100}%`,
                            }}
                            title={`${count} ${status}`}
                          />
                        );
                      },
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <StatusChips byStatus={batchStatus.by_status} />
                    <span className="text-xs text-text-muted">
                      {batchStatus.total.toLocaleString()} total
                      {activeQueued > 0 ? " · sending…" : " · settled"}
                    </span>
                  </div>
                  {failures.length > 0 ? (
                    <div className="mt-4 overflow-x-auto">
                      <p className="text-xs font-medium text-red-300">
                        Failures (latest {failures.length})
                      </p>
                      <table className="mt-2 w-full min-w-[420px] text-left text-xs">
                        <tbody>
                          {failures.map((row) => (
                            <tr
                              key={`${row.phone}-${row.updated_at}`}
                              className="border-t border-border-soft"
                            >
                              <td className="py-1.5 pr-3 font-mono text-text-secondary">
                                {row.phone}
                              </td>
                              <td className="py-1.5 pr-3 text-text-muted">
                                {row.error ?? "unknown error"}
                              </td>
                              <td className="py-1.5 text-right text-text-muted">
                                {fmtWhen(row.updated_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {/* Recent batches */}
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>Recent blasts</h2>
              <button type="button" onClick={() => void loadBatches()} className={ghostButtonClass}>
                Refresh
              </button>
            </div>
            {batchesError ? (
              <p className="mt-3 text-sm text-red-400">{batchesError}</p>
            ) : batchesLoading ? (
              <p className="mt-3 text-sm text-text-muted">Loading…</p>
            ) : batches.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">
                No blasts yet. The first one will show up here with per-status
                delivery counts.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead>
                    <tr className="text-text-muted">
                      <th className="pb-2 pr-3 font-medium">Batch</th>
                      <th className="pb-2 pr-3 font-medium">Started</th>
                      <th className="pb-2 pr-3 font-medium">Status</th>
                      <th className="pb-2 font-medium">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((batch) => (
                      <tr
                        key={batch.batch_key}
                        onClick={() => setActiveBatch(batch.batch_key)}
                        className={`cursor-pointer border-t border-border-soft hover:bg-border-soft/30 ${
                          activeBatch === batch.batch_key ? "bg-border-soft/30" : ""
                        }`}
                      >
                        <td className="max-w-[160px] truncate py-2 pr-3 font-mono text-text-secondary">
                          {batch.batch_key}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-text-muted">
                          {fmtWhen(batch.first_created_at)}
                        </td>
                        <td className="py-2 pr-3">
                          <StatusChips byStatus={batch.by_status} />
                        </td>
                        <td className="max-w-[220px] truncate py-2 text-text-muted">
                          {batch.body}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right column */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          {/* Test send */}
          <section className={cardClass}>
            <h2 className={cardTitleClass}>Test send</h2>
            <p className="mt-1 text-xs text-text-muted">
              One real SMS to a single number (use your own). Costs ~1¢. Any
              number format works — spaces, dashes, and parens are fine.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <input
                type="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="+1 917 555 1234"
                className={inputClass}
              />
              <textarea
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                rows={3}
                maxLength={1000}
                className={`${inputClass} resize-none`}
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={testBusy || !testPhone.trim() || !testBody.trim()}
                  onClick={() => setConfirmTest(true)}
                  className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-300 disabled:opacity-40"
                >
                  {testBusy ? "…" : "Send test SMS"}
                </button>
                <span className="text-xs text-text-muted">
                  Then reply STOP / START / HELP to check the auto-replies.
                </span>
              </div>
              {testError ? <p className="text-sm text-red-400">{testError}</p> : null}
              {testResult ? (
                <p className="break-words text-sm text-emerald-300">{testResult}</p>
              ) : null}
            </div>
          </section>

          {/* Opt-outs */}
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>
                Opt-outs{" "}
                <span className="text-sm font-normal text-text-muted">
                  {optOutTotal.toLocaleString()}
                </span>
              </h2>
              <button
                type="button"
                onClick={() => void loadOptOuts(optOutSearch)}
                className={ghostButtonClass}
              >
                Refresh
              </button>
            </div>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void loadOptOuts(optOutSearch);
              }}
            >
              <input
                type="text"
                value={optOutSearch}
                onChange={(e) => setOptOutSearch(e.target.value)}
                placeholder="Search phone…"
                className={inputClass}
              />
              <button type="submit" className={ghostButtonClass}>
                Search
              </button>
            </form>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void addOptOut();
              }}
            >
              <input
                type="tel"
                value={optOutAdd}
                onChange={(e) => setOptOutAdd(e.target.value)}
                placeholder="Suppress a number…"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={optOutBusy || !optOutAdd.trim()}
                className={ghostButtonClass}
              >
                Add
              </button>
            </form>
            {optOutError ? (
              <p className="mt-2 text-sm text-red-400">{optOutError}</p>
            ) : null}
            <ul className="mt-3 flex flex-col divide-y divide-border-soft">
              {optOuts.length === 0 ? (
                <li className="py-2 text-sm text-text-muted">
                  No opt-outs{optOutSearch ? " match" : " yet"}.
                </li>
              ) : (
                optOuts.map((row) => (
                  <li
                    key={row.phone}
                    className="flex items-center justify-between gap-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-text-primary">{row.phone}</p>
                      <p className="truncate text-[11px] text-text-muted">
                        {row.source} · {fmtWhen(row.opted_out_at)}
                        {row.last_message ? ` · “${row.last_message}”` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveOptOut(row.phone)}
                      className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-text-muted hover:text-red-300"
                    >
                      Remove
                    </button>
                  </li>
                ))
              )}
            </ul>
            {optOutTotal > optOuts.length ? (
              <p className="mt-2 text-[11px] text-text-muted">
                Showing {optOuts.length} of {optOutTotal.toLocaleString()} — search
                to narrow.
              </p>
            ) : null}
          </section>

          {/* Inbound */}
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>
                Inbound texts{" "}
                <span className="text-sm font-normal text-text-muted">
                  {inboundTotal.toLocaleString()}
                </span>
              </h2>
              <button type="button" onClick={() => void loadInbound()} className={ghostButtonClass}>
                Refresh
              </button>
            </div>
            {inboundError ? (
              <p className="mt-3 text-sm text-red-400">{inboundError}</p>
            ) : null}
            <ul className="mt-3 flex flex-col divide-y divide-border-soft">
              {inbound.length === 0 ? (
                <li className="py-2 text-sm text-text-muted">
                  Nothing yet. STOP/START/HELP replies and every other inbound
                  text land here via the Telnyx webhook.
                </li>
              ) : (
                inbound.map((row, index) => (
                  <li key={`${row.phone}-${row.received_at}-${index}`} className="py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-xs text-text-primary">
                        {row.phone}
                      </span>
                      <span className="flex items-center gap-2">
                        <KeywordChip keyword={row.keyword} />
                        <span className="text-[11px] text-text-muted">
                          {fmtWhen(row.received_at)}
                        </span>
                      </span>
                    </div>
                    {row.body ? (
                      <p className="mt-1 break-words text-xs text-text-secondary">
                        {row.body}
                      </p>
                    ) : null}
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
      </div>

      {/* Canary confirm */}
      <AdminConfirmModal
        open={confirmCanary}
        title={`Send canary to ${canaryCount} ${canaryCount === 1 ? "person" : "people"}?`}
        confirmLabel={`Send ${canaryCount}`}
        variant="danger"
        busy={composeBusy}
        onCancel={() => setConfirmCanary(false)}
        onConfirm={() => {
          void runBlast({ dryRun: false, limit: canaryCount }).then((ok) => {
            if (ok) setConfirmCanary(false);
          });
        }}
      >
        <p>
          Sends {canaryCount} real SMS to the first {canaryCount} of the{" "}
          <span className="font-semibold">{audience}</span> audience (~
          {fmtUsd(canaryCount * Math.max(segments, 1) * COST_PER_SEGMENT_USD)}).
        </p>
        {!inWindow ? (
          <p className="mt-1 text-amber-300">
            Heads up: it&apos;s outside the 2–8pm ET window.
          </p>
        ) : null}
      </AdminConfirmModal>

      {/* Test-send confirm */}
      <AdminConfirmModal
        open={confirmTest}
        title="Send 1 real test SMS?"
        confirmLabel="Send it"
        variant="danger"
        busy={testBusy}
        onCancel={() => setConfirmTest(false)}
        onConfirm={() => void submitTestSend()}
      >
        <p>
          Sends one live message to{" "}
          <span className="font-mono">{testPhone.trim()}</span> via Telnyx
          (~1¢). Use your own phone.
        </p>
      </AdminConfirmModal>

      {/* Opt-out removal confirm */}
      <AdminConfirmModal
        open={confirmRemoveOptOut !== null}
        title="Remove this opt-out?"
        confirmLabel="Remove"
        variant="danger"
        busy={optOutBusy}
        onCancel={() => setConfirmRemoveOptOut(null)}
        onConfirm={() => void removeOptOut()}
      >
        <p>
          <span className="font-mono">{confirmRemoveOptOut}</span> becomes
          textable again. Only do this if the person explicitly asked to
          re-subscribe — texting someone who said STOP is TCPA exposure
          ($500–$1,500 per message).
        </p>
      </AdminConfirmModal>

      {/* Full blast confirm — typed audience name required */}
      {confirmBlast ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          onClick={composeBusy ? undefined : () => setConfirmBlast(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-border-soft bg-surface p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-base font-bold text-text-primary">
              Send the full blast?
            </h2>
            <div className="mt-1.5 text-xs leading-relaxed text-text-secondary">
              <p>
                {dryRun ? (
                  <>
                    <span className="font-semibold">
                      {dryRun.recipients.toLocaleString()}
                    </span>{" "}
                    real messages to the{" "}
                    <span className="font-semibold">{audience}</span> audience —
                    est {fmtUsd(dryRun.estimated_cost_usd)}. This cannot be
                    unsent.
                  </>
                ) : (
                  <>Sends to the whole {audience} audience. This cannot be unsent.</>
                )}
              </p>
              {!inWindow ? (
                <p className="mt-1 text-amber-300">
                  It&apos;s currently outside the 2–8pm ET send window — carriers
                  and the TCPA prefer daytime sends.
                </p>
              ) : null}
              <p className="mt-2">
                Type <span className="font-mono font-semibold">{audience}</span>{" "}
                to confirm:
              </p>
              <input
                type="text"
                value={blastTyped}
                onChange={(e) => setBlastTyped(e.target.value)}
                autoFocus
                className="mt-1.5 w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary outline-none focus:border-red-500/60"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={composeBusy}
                onClick={() => setConfirmBlast(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-muted hover:text-text-primary disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={composeBusy || blastTyped.trim() !== audience}
                onClick={() => {
                  void runBlast({ dryRun: false }).then((ok) => {
                    if (ok) setConfirmBlast(false);
                  });
                }}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                {composeBusy ? "…" : "Send blast"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
