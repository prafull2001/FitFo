"use client";

/**
 * Systems — every automated marketing sender FitFo has, and whether it is
 * actually running right now.
 *
 * This exists because the 31-day coaching lead drip was believed to be live
 * for weeks while it had never sent anything: its migration was never
 * applied, its scheduler job no-ops without a Resend key, and it had no UI at
 * all, so nobody could check. This panel's only job is to make "is this
 * actually sending?" answerable at a glance, for every sender, every time —
 * see apps/api/app/services/marketing_systems.py for the backing contract.
 *
 * The endpoint is designed to work when nothing is deployed (every stat can
 * be null, `enabled` can be null), so this panel renders defensively at every
 * level rather than assuming any field is present.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, HelpCircle, RefreshCw, XCircle } from "lucide-react";

import { leadDripApi, marketingApi } from "./api";
import type {
  LeadDripEnrollResult,
  LeadDripStatus,
  LeadDripTestSendResult,
  LeadDripTickResult,
  MarketingSystem,
  MarketingSystemsOverview,
} from "./types";
import {
  Card,
  ConfirmModal,
  EmptyState,
  ErrorNote,
  Field,
  Metric,
  StatChips,
  TextInput,
  WarnNote,
  cardTitleClass,
  dangerButtonClass,
  ghostButtonClass,
  primaryButtonClass,
} from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

// ---------------------------------------------------------------------------
// State badge — the "prominent, unmissable" Sending / Blocked / Not probed
// read on every card. `enabled` is a tri-state, not a boolean, on purpose:
// null is not "false", it means this sender's real status was never checked.
// ---------------------------------------------------------------------------

type SystemState = "sending" | "blocked" | "not_probed";

function stateOf(system: MarketingSystem): SystemState {
  if (system.enabled === true) return "sending";
  if (system.enabled === false) return "blocked";
  return "not_probed";
}

const STATE_META: Record<
  SystemState,
  { label: string; icon: typeof CheckCircle2; className: string }
> = {
  sending: {
    label: "Sending",
    icon: CheckCircle2,
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  },
  blocked: {
    label: "Blocked",
    icon: XCircle,
    className: "border-red-500/40 bg-red-500/10 text-red-300",
  },
  not_probed: {
    label: "Not probed",
    icon: HelpCircle,
    className: "border-border-soft bg-surface-muted text-text-muted",
  },
};

function StateBadge({ system }: { system: MarketingSystem }) {
  const meta = STATE_META[stateOf(system)];
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide ${meta.className}`}
    >
      <Icon className="h-3.5 w-3.5" /> {meta.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Stat rendering — `stats` is a free-form record because each system's shape
// differs (see MarketingSystem in types.ts). A `null` value means "unknown,
// tables not deployed" and must never collapse to 0; a numeric record (only
// `by_status` today) gets the same StatChips treatment used elsewhere.
// ---------------------------------------------------------------------------

function statText(value: unknown): string {
  if (value === null) return "unknown — tables not deployed";
  if (typeof value === "number") return value.toLocaleString();
  if (typeof value === "string") return value;
  return "—";
}

function asStatusCounts(value: unknown): Record<string, number> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.some(([, v]) => typeof v !== "number")) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}

function StatsGrid({ stats }: { stats: Record<string, unknown> }) {
  const entries = Object.entries(stats);
  if (!entries.length) return null;
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {entries.map(([key, value]) => {
        const counts = asStatusCounts(value);
        if (counts) {
          return (
            <div
              key={key}
              className="col-span-full flex flex-col gap-1.5 rounded-xl border border-border-soft bg-surface-muted/40 px-3 py-2.5"
            >
              <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">
                {key.replace(/_/g, " ")}
              </p>
              {Object.keys(counts).length ? (
                <StatChips counts={counts} />
              ) : (
                <span className="text-xs text-text-muted">No leads enrolled yet.</span>
              )}
            </div>
          );
        }
        return <Metric key={key} label={key.replace(/_/g, " ")} value={statText(value)} />;
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Scheduler banner — the single most common reason an operator swears
// something is on and nothing arrives. This has to be the loudest thing on
// the page when it's off, so it's a full banner, not a chip.
// ---------------------------------------------------------------------------

function SchedulerBanner({ running }: { running: boolean }) {
  if (!running) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-4">
        <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-300" />
        <div>
          <p className="font-display text-lg font-bold text-red-200">
            The notification scheduler is not running on this instance
          </p>
          <p className="mt-1 text-sm leading-relaxed text-red-300/90">
            Nothing below can send from here — not because of any individual system&apos;s own switch, but because
            the process that drives every scheduler job is off on this instance (DISABLE_NOTIFICATION_SCHEDULER).
            Only one replica behind HAProxy runs it; if that&apos;s a different instance, this is expected — but if
            it isn&apos;t, this single fact is why nothing is sending.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
      <CheckCircle2 className="h-4 w-4 shrink-0" /> The notification scheduler is running on this instance.
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-system card
// ---------------------------------------------------------------------------

function SystemCard({
  system,
  systemsByKey,
}: {
  system: MarketingSystem;
  systemsByKey: Map<string, MarketingSystem>;
}) {
  const supersededByName = system.superseded_by
    ? (systemsByKey.get(system.superseded_by)?.name ?? system.superseded_by)
    : null;

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-text-primary">{system.name}</h3>
          <p className="mt-1 text-sm leading-relaxed text-text-secondary">{system.what}</p>
        </div>
        <StateBadge system={system} />
      </div>

      <div className="flex flex-wrap gap-2 text-[11px]">
        <span className="rounded-md bg-surface-muted px-2 py-1 font-medium text-text-secondary">
          Channel: {system.channel}
        </span>
        <span className="rounded-md bg-surface-muted px-2 py-1 font-medium text-text-secondary">
          Job: {system.scheduler_job} · {system.interval}
        </span>
        <span className="rounded-md bg-surface-muted px-2 py-1 font-mono text-text-secondary">
          Kill switch: {system.kill_switch}
        </span>
        {system.migration ? (
          <span className="rounded-md bg-surface-muted px-2 py-1 font-mono text-text-secondary">
            {system.migration}
          </span>
        ) : null}
      </div>

      {/* blocked_by reasons are written to be read by a person — shown verbatim,
          in full, as primary card content. Never truncated or hidden. */}
      {system.blocked_by.length > 0 ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-red-300">Why nothing is sending</p>
          <ul className="flex flex-col gap-1.5">
            {system.blocked_by.map((reason) => (
              <li key={reason} className="text-sm leading-relaxed text-red-200">
                {reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <StatsGrid stats={system.stats} />

      {system.superseded_by ? (
        <WarnNote>
          Superseded by <strong>{supersededByName}</strong>.{system.note ? ` ${system.note}` : ""}
        </WarnNote>
      ) : system.note ? (
        <p className="text-xs text-text-muted">{system.note}</p>
      ) : null}

      {system.admin_path ? (
        <a href={system.admin_path} className="w-fit text-xs font-semibold text-primary hover:underline">
          Open {system.name} →
        </a>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 31-day lead drip — expanded controls section. This drip has a complete
// admin API and, as of this proxy, a UI — the exact gap that let it be
// believed live for weeks while never sending a thing.
// ---------------------------------------------------------------------------

function LeadDripControls({
  system,
  onError,
  onNotice,
}: {
  system: MarketingSystem;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  // ---- status ----
  const [status, setStatus] = useState<LeadDripStatus | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const refreshStatus = useCallback(async () => {
    setStatusBusy(true);
    try {
      const result = await leadDripApi.status();
      setStatus(result);
    } catch (err) {
      onError(errorMessage(err, "Failed to load drip status."));
    } finally {
      setStatusBusy(false);
    }
  }, [onError]);

  useEffect(() => {
    void refreshStatus();
    // Only on mount — refreshStatus is re-triggered explicitly after enroll/tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- dry-run tick ----
  const [dryRunLimit, setDryRunLimit] = useState(200);
  const [dryRunBusy, setDryRunBusy] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<LeadDripTickResult | null>(null);

  const runDryTick = useCallback(async () => {
    setDryRunBusy(true);
    try {
      const result = await leadDripApi.tick({ limit: dryRunLimit, dry_run: true });
      setDryRunResult(result);
      onNotice(`Dry-run tick: would send ${result.would_send} of ${result.considered} considered.`);
    } catch (err) {
      onError(errorMessage(err, "Dry-run tick failed."));
    } finally {
      setDryRunBusy(false);
    }
  }, [dryRunLimit, onError, onNotice]);

  // ---- enroll pending leads ----
  const [enrollLimit, setEnrollLimit] = useState(500);
  const [enrollBusy, setEnrollBusy] = useState(false);
  const [enrollResult, setEnrollResult] = useState<LeadDripEnrollResult | null>(null);

  const runEnroll = useCallback(async () => {
    setEnrollBusy(true);
    try {
      const result = await leadDripApi.enroll(enrollLimit);
      setEnrollResult(result);
      onNotice(`Enrolled ${result.enrolled} new lead${result.enrolled === 1 ? "" : "s"}.`);
      void refreshStatus();
    } catch (err) {
      onError(errorMessage(err, "Enroll failed."));
    } finally {
      setEnrollBusy(false);
    }
  }, [enrollLimit, onError, onNotice, refreshStatus]);

  // ---- approval send: the whole sequence to one inbox ----
  const [approvalTo, setApprovalTo] = useState("");
  const [approvalCoachHandle, setApprovalCoachHandle] = useState("");
  const [approvalDays, setApprovalDays] = useState("");
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalResult, setApprovalResult] = useState<LeadDripTestSendResult | null>(null);
  const [confirmApproval, setConfirmApproval] = useState(false);

  // "1,3,5" -> [1,3,5]; blank or unparseable -> undefined, which the API reads
  // as "all 31" rather than "none", so a typo can never silently send nothing.
  const parsedApprovalDays = useMemo(() => {
    const parts = approvalDays
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31);
    return parts.length > 0 ? parts : undefined;
  }, [approvalDays]);

  const runApprovalSend = useCallback(async () => {
    setApprovalBusy(true);
    try {
      const result = await leadDripApi.testSend({
        to: approvalTo.trim(),
        coach_handle: approvalCoachHandle.trim() || undefined,
        days: parsedApprovalDays,
        name: undefined,
      });
      setApprovalResult(result);
      setConfirmApproval(false);
      onNotice(
        `Sent ${result.sent} of ${result.days.length} to ${result.to}` +
          (result.failed > 0 ? ` (${result.failed} failed)` : ""),
      );
    } catch (err) {
      onError(errorMessage(err, "Approval send failed."));
    } finally {
      setApprovalBusy(false);
    }
  }, [approvalTo, approvalCoachHandle, parsedApprovalDays, onError, onNotice]);

  // ---- preview day N ----
  const [previewDay, setPreviewDay] = useState(1);
  const [previewCoachHandle, setPreviewCoachHandle] = useState("");
  const [previewName, setPreviewName] = useState("");
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const loadPreview = useCallback(async () => {
    setPreviewBusy(true);
    try {
      const html = await leadDripApi.previewDay(previewDay, {
        coach_handle: previewCoachHandle.trim() || undefined,
        name: previewName.trim() || undefined,
      });
      setPreviewHtml(html);
    } catch (err) {
      onError(errorMessage(err, "Preview failed to load."));
    } finally {
      setPreviewBusy(false);
    }
  }, [previewDay, previewCoachHandle, previewName, onError]);

  // ---- real (non-dry-run) tick — sends real email ----
  const [realLimit, setRealLimit] = useState(50);
  const [confirmSend, setConfirmSend] = useState(false);
  const [realBusy, setRealBusy] = useState(false);
  const [realResult, setRealResult] = useState<LeadDripTickResult | null>(null);

  const runRealTick = useCallback(async () => {
    setRealBusy(true);
    try {
      const result = await leadDripApi.tick({ limit: realLimit, dry_run: false });
      setRealResult(result);
      onNotice(`Sent ${result.sent} real email${result.sent === 1 ? "" : "s"} (${result.failed} failed).`);
      void refreshStatus();
    } catch (err) {
      onError(errorMessage(err, "Tick failed."));
    } finally {
      setRealBusy(false);
      setConfirmSend(false);
    }
  }, [realLimit, onError, onNotice, refreshStatus]);

  return (
    <Card title="31-day coaching lead drip — controls">
      <p className="text-xs text-text-muted">
        Talks directly to the drip&apos;s admin API, proxied at{" "}
        <span className="font-mono">/api/admin/lead-drip/*</span>.
      </p>

      {system.tables_deployed === false ? (
        <div className="mt-3">
          <WarnNote>
            Its tables are not deployed — migration <span className="font-mono">{system.migration}</span> has not
            been applied, so every call below will fail until it is.
          </WarnNote>
        </div>
      ) : null}

      {/* Status */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-text-primary">Status</p>
          <button type="button" onClick={() => void refreshStatus()} disabled={statusBusy} className={ghostButtonClass}>
            {statusBusy ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        {status ? (
          <div className="flex flex-wrap items-start gap-3">
            <Metric label="Enrolled total" value={status.total} />
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">By status</p>
              {Object.keys(status.by_status).length ? (
                <StatChips counts={status.by_status} />
              ) : (
                <span className="text-xs text-text-muted">No leads enrolled yet.</span>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-text-muted">{statusBusy ? "Loading…" : "No status loaded yet."}</p>
        )}
      </div>

      {/* Dry-run tick */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft p-3">
        <p className="text-sm font-semibold text-text-primary">Dry-run tick</p>
        <p className="text-xs text-text-muted">Resolves what would send right now. Writes nothing, sends nothing.</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Limit" className="w-32">
            <TextInput
              type="number"
              min={1}
              max={2000}
              value={dryRunLimit}
              onChange={(e) => setDryRunLimit(Number(e.target.value) || 1)}
            />
          </Field>
          <button type="button" onClick={() => void runDryTick()} disabled={dryRunBusy} className={primaryButtonClass}>
            {dryRunBusy ? "Running…" : "Run dry-run tick"}
          </button>
        </div>
        {dryRunResult ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Considered" value={dryRunResult.considered} />
            <Metric
              label="Would send"
              value={dryRunResult.would_send}
              tone={dryRunResult.would_send > 0 ? "warn" : "default"}
            />
            <Metric label="Not due" value={dryRunResult.skipped_not_due} />
            <Metric label="Errors" value={dryRunResult.errors} tone={dryRunResult.errors > 0 ? "bad" : "default"} />
          </div>
        ) : null}
      </div>

      {/* Enroll */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft p-3">
        <p className="text-sm font-semibold text-text-primary">Enroll pending leads</p>
        <p className="text-xs text-text-muted">
          Scans the lead tables and enrolls anyone new who qualifies. Writes rows; sends no email.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Limit" className="w-32">
            <TextInput
              type="number"
              min={1}
              max={5000}
              value={enrollLimit}
              onChange={(e) => setEnrollLimit(Number(e.target.value) || 1)}
            />
          </Field>
          <button type="button" onClick={() => void runEnroll()} disabled={enrollBusy} className={primaryButtonClass}>
            {enrollBusy ? "Enrolling…" : "Enroll pending leads"}
          </button>
        </div>
        {enrollResult ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Candidates" value={enrollResult.candidates} />
            <Metric label="Enrolled" value={enrollResult.enrolled} tone="good" />
            <Metric label="Already enrolled" value={enrollResult.skipped_existing} />
            <Metric
              label="Suppressed / purchased"
              value={enrollResult.skipped_suppressed + enrollResult.skipped_purchased}
            />
          </div>
        ) : null}
      </div>

      {/* Approval send — the whole sequence to one inbox, nobody enrolled.
          Runs server-side, so it needs no local email credentials. This is the
          step that should happen before any real lead is enrolled. */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft p-3">
        <p className="text-sm font-semibold text-text-primary">Send the sequence to yourself for approval</p>
        <p className="text-xs leading-relaxed text-text-tertiary">
          Sends real email to one address and enrolls nobody, so you can read all 31 days in an inbox before a
          single lead gets one. Leave days blank for the full sequence, or list them like{" "}
          <span className="font-mono">1,3,5</span>. Subjects arrive prefixed with the day number.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Send to" className="w-56">
            <TextInput
              type="email"
              value={approvalTo}
              onChange={(e) => setApprovalTo(e.target.value)}
              placeholder="you@fitfo.app"
            />
          </Field>
          <Field label="Coach handle (optional)" className="w-40">
            <TextInput
              value={approvalCoachHandle}
              onChange={(e) => setApprovalCoachHandle(e.target.value)}
              placeholder="defaults to Jacob & Nuno"
            />
          </Field>
          <Field label="Days (optional)" className="w-36">
            <TextInput
              value={approvalDays}
              onChange={(e) => setApprovalDays(e.target.value)}
              placeholder="all 31"
            />
          </Field>
          <button
            type="button"
            onClick={() => setConfirmApproval(true)}
            disabled={approvalBusy || !approvalTo.trim()}
            className={primaryButtonClass}
          >
            {approvalBusy ? "Sending…" : "Send to me"}
          </button>
        </div>
        {approvalResult ? (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Metric label="Sent" value={approvalResult.sent} tone="good" />
              <Metric
                label="Failed"
                value={approvalResult.failed}
                tone={approvalResult.failed > 0 ? "bad" : "default"}
              />
              <Metric label="Days requested" value={approvalResult.days.length} />
            </div>
            {approvalResult.failed > 0 ? (
              <ErrorNote
                message={approvalResult.results
                  .filter((r) => r.status === "failed")
                  .slice(0, 5)
                  .map((r) => `Day ${r.day}: ${r.error ?? "unknown error"}`)
                  .join(" · ")}
              />
            ) : null}
          </>
        ) : null}
      </div>

      {/* Preview day N */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border-soft p-3">
        <p className="text-sm font-semibold text-text-primary">Preview day N</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Day (1–31)" className="w-28">
            <TextInput
              type="number"
              min={1}
              max={31}
              value={previewDay}
              onChange={(e) => setPreviewDay(Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
            />
          </Field>
          <Field label="Coach handle (optional)" className="w-40">
            <TextInput
              value={previewCoachHandle}
              onChange={(e) => setPreviewCoachHandle(e.target.value)}
              placeholder="e.g. jacobandnuno"
            />
          </Field>
          <Field label="Name (optional)" className="w-40">
            <TextInput value={previewName} onChange={(e) => setPreviewName(e.target.value)} placeholder="Alex" />
          </Field>
          <button type="button" onClick={() => void loadPreview()} disabled={previewBusy} className={primaryButtonClass}>
            {previewBusy ? "Loading…" : "Load preview"}
          </button>
        </div>
        {previewHtml ? (
          <div className="mt-1 flex justify-center overflow-x-auto rounded-2xl border border-border-soft bg-surface-muted/40 p-3">
            <iframe
              srcDoc={previewHtml}
              sandbox=""
              title={`Lead drip day ${previewDay} preview`}
              style={{ width: 600, height: 640 }}
              className="max-w-full rounded-lg border border-border-soft bg-white"
            />
          </div>
        ) : null}
      </div>

      {/* Real (non-dry-run) tick — sends real email, gated behind a typed
          confirm phrase, same pattern as the engine's master switch. */}
      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-3">
        <p className="text-sm font-semibold text-red-200">Send real emails now</p>
        <p className="text-xs leading-relaxed text-red-300/90">
          Runs a real, non-dry-run tick: sends to whichever enrolled leads are due, up to the limit below, using
          the live email provider. This is not a test and cannot be undone.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Limit (max real sends this call)" className="w-56">
            <TextInput
              type="number"
              min={1}
              max={2000}
              value={realLimit}
              onChange={(e) => setRealLimit(Number(e.target.value) || 1)}
            />
          </Field>
          <button type="button" onClick={() => setConfirmSend(true)} disabled={realBusy} className={dangerButtonClass}>
            Send for real…
          </button>
        </div>
        {realResult ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Sent" value={realResult.sent} tone="bad" />
            <Metric label="Failed" value={realResult.failed} tone={realResult.failed > 0 ? "bad" : "default"} />
            <Metric label="Considered" value={realResult.considered} />
            <Metric label="Not due" value={realResult.skipped_not_due} />
          </div>
        ) : null}
      </div>

      <ConfirmModal
        open={confirmApproval}
        title="Send the sequence to yourself?"
        confirmLabel="Send to me"
        busy={approvalBusy}
        onCancel={() => setConfirmApproval(false)}
        onConfirm={() => void runApprovalSend()}
      >
        <p>
          Sends <strong>{parsedApprovalDays ? parsedApprovalDays.length : 31}</strong> real email
          {(parsedApprovalDays ? parsedApprovalDays.length : 31) === 1 ? "" : "s"} to{" "}
          <strong>{approvalTo.trim() || "nobody"}</strong>, one at a time. No lead is enrolled and nobody else
          receives anything, so this is safe to run before the drip goes live.
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={confirmSend}
        title="Send real drip emails now?"
        confirmLabel="Send for real"
        requirePhrase="SEND FOR REAL"
        danger
        busy={realBusy}
        onCancel={() => setConfirmSend(false)}
        onConfirm={() => void runRealTick()}
      >
        <p>
          This calls the real tick with <strong>dry_run: false</strong>, sending up to{" "}
          <strong>{realLimit}</strong> real email{realLimit === 1 ? "" : "s"} this call
          {status ? (
            <>
              , drawn from <strong>{status.total.toLocaleString()}</strong> leads currently enrolled in the drip
            </>
          ) : null}
          . Only whoever is actually due right now receives mail — this cannot tell you that number in advance,
          only cap it. There is no undo once a message sends.
        </p>
      </ConfirmModal>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Panel root
// ---------------------------------------------------------------------------

export function SystemsPanel(props: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { onError, onNotice } = props;

  const [data, setData] = useState<MarketingSystemsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await marketingApi.systems();
      setData(result);
      setLoadError(null);
    } catch (err) {
      const message = errorMessage(err, "Failed to load systems.");
      setLoadError(message);
      onError(message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const systemsByKey = useMemo(() => new Map((data?.systems ?? []).map((s) => [s.key, s])), [data]);
  const drip = data?.systems.find((s) => s.key === "coaching_lead_drip") ?? null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={cardTitleClass}>Systems</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Every automated sender FitFo has, and whether it is actually sending right now.
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className={ghostButtonClass}>
          <span className="inline-flex items-center gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </span>
        </button>
      </div>

      <ErrorNote message={loadError} />

      {data ? (
        <>
          <SchedulerBanner running={data.scheduler_running} />

          <div className="grid gap-3 sm:grid-cols-3">
            <Metric label="Systems" value={data.summary.total} />
            <Metric
              label="Confirmed sending"
              value={data.summary.confirmed_sending}
              tone={data.summary.confirmed_sending > 0 ? "good" : "default"}
            />
            <Metric
              label="Confirmed blocked"
              value={data.summary.confirmed_blocked}
              tone={data.summary.confirmed_blocked > 0 ? "bad" : "default"}
            />
          </div>

          <p className="text-xs text-text-muted">{data.note}</p>

          <div className="grid gap-4 lg:grid-cols-2">
            {data.systems.map((system) => (
              <SystemCard key={system.key} system={system} systemsByKey={systemsByKey} />
            ))}
          </div>

          {drip ? <LeadDripControls system={drip} onError={onError} onNotice={onNotice} /> : null}
        </>
      ) : loading ? (
        <p className="text-sm text-text-muted">Loading systems…</p>
      ) : (
        <EmptyState title="Could not load systems" hint="Try refreshing." />
      )}
    </div>
  );
}
