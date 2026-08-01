"use client";

/**
 * Schedule, sending identity, throttles, enrollment rules, and the readiness
 * gate for a single campaign.
 *
 * Draft state only re-syncs from `props.campaign` when the campaign identity
 * changes (see the effect below) — not on every parent re-render — so a
 * background refresh (e.g. another tab ticking the campaign) never clobbers
 * whatever the operator is mid-typing.
 */

import { useEffect, useMemo, useState } from "react";

import { marketingApi } from "./api";
import type { Campaign, Readiness, ScheduleMode } from "./types";
import {
  Card,
  ConfirmModal,
  ErrorNote,
  Field,
  InfoNote,
  Metric,
  Select,
  StatusPill,
  TextInput,
  Toggle,
  WarnNote,
  WEEKDAYS,
  ghostButtonClass,
  labelClass,
  primaryButtonClass,
  useHourOptions,
} from "./ui";
import { RefreshCw } from "lucide-react";

type MarketingOptions = Awaited<ReturnType<typeof marketingApi.options>>;

/** The four `CHAINABLE_STATUSES` marketing_campaigns.py accepts for
 * `chain_on_statuses` — kept in sync with that list by hand, since the
 * backend does not expose it as an /options entry. */
const CHAIN_STATUS_OPTIONS: { value: string; label: string; hint: string }[] = [
  {
    value: "completed",
    label: "Completed",
    hint: "Finished every step in this campaign normally. The default, and almost always what you want checked.",
  },
  {
    value: "converted",
    label: "Converted",
    hint: "Became a paying customer mid-sequence. Usually leave this off — a brand-new customer chained into a nurture rotation gets pitched what they just bought.",
  },
  {
    value: "unsubscribed",
    label: "Unsubscribed",
    hint: "Opted out of this campaign.",
  },
  {
    value: "failed",
    label: "Failed",
    hint: "Every send in this campaign bounced or errored.",
  },
];

const CHAIN_RISK_STATUSES = new Set(["unsubscribed", "failed"]);

const SCHEDULE_MODE_OPTIONS: { value: ScheduleMode; label: string; hint: string }[] = [
  {
    value: "sequence",
    label: "Sequence",
    hint: "Steps go out a fixed number of days after enrollment, one after another.",
  },
  {
    value: "event",
    label: "Webinar event",
    hint: "Steps are timed offsets around one event date — reminders before, a go-live moment, and a replay after.",
  },
  {
    value: "evergreen",
    label: "Evergreen",
    hint: "A rotating pool of messages that never ends, picking whichever angle each person has seen least.",
  },
];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * `datetime-local` inputs read and write local wall-clock time; the backend
 * stores `event_at` as UTC. The Date constructor and toISOString() already do
 * that conversion correctly (same pattern used for scheduling live sessions
 * elsewhere in the admin dashboard), so these two helpers just extract/rebuild
 * the local-format string around it.
 */
function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInputValue(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

type Draft = {
  coach_id: string;
  schedule_mode: ScheduleMode;
  timezone: string;
  send_hour_local: number;
  send_minute_local: number;
  quiet_start_hour: number;
  quiet_end_hour: number;
  send_weekdays: number[];
  default_delay_days: number;
  send_anchor: "enrollment" | "local_time";
  from_name: string;
  from_email: string;
  reply_to: string;
  sms_from_number: string;
  daily_send_cap: number;
  throttle_per_sec: number;
  auto_enroll: boolean;
  auto_enroll_sources: string[];
  exclude_customers: boolean;
  stop_on_conversion: boolean;
  // event mode
  event_at: string;
  event_url: string;
  event_duration_minutes: number;
  event_session_id: string;
  // evergreen mode
  email_gap_hours: number;
  sms_gap_hours: number;
  daily_budget_usd: number;
  max_messages_per_contact: number;
  // 237 — hand-off to the next campaign on completion.
  on_complete_campaign_id: string;
  chain_on_statuses: string[];
};

function toDraft(campaign: Campaign): Draft {
  return {
    coach_id: campaign.coach_id ?? "",
    schedule_mode: campaign.schedule_mode ?? "sequence",
    timezone: campaign.timezone ?? "America/New_York",
    send_hour_local: campaign.send_hour_local,
    send_minute_local: campaign.send_minute_local,
    quiet_start_hour: campaign.quiet_start_hour,
    quiet_end_hour: campaign.quiet_end_hour,
    send_weekdays: [...campaign.send_weekdays].sort((a, b) => a - b),
    default_delay_days: campaign.default_delay_days,
    send_anchor: campaign.send_anchor,
    from_name: campaign.from_name ?? "",
    from_email: campaign.from_email ?? "",
    reply_to: campaign.reply_to ?? "",
    sms_from_number: campaign.sms_from_number ?? "",
    daily_send_cap: campaign.daily_send_cap,
    throttle_per_sec: campaign.throttle_per_sec,
    auto_enroll: campaign.auto_enroll,
    auto_enroll_sources: [...campaign.auto_enroll_sources],
    exclude_customers: campaign.exclude_customers,
    stop_on_conversion: campaign.stop_on_conversion,
    event_at: toLocalInputValue(campaign.event_at),
    event_url: campaign.event_url ?? "",
    event_duration_minutes: campaign.event_duration_minutes ?? 60,
    event_session_id: campaign.event_session_id ?? "",
    email_gap_hours: campaign.email_gap_hours,
    sms_gap_hours: campaign.sms_gap_hours,
    daily_budget_usd: campaign.daily_budget_usd,
    max_messages_per_contact: campaign.max_messages_per_contact,
    on_complete_campaign_id: campaign.on_complete_campaign_id ?? "",
    chain_on_statuses:
      campaign.chain_on_statuses && campaign.chain_on_statuses.length
        ? [...campaign.chain_on_statuses]
        : ["completed"],
  };
}

/**
 * `coach_id`, `event_session_id` and `on_complete_campaign_id` are uuid
 * foreign keys — an empty string is not a valid uuid, so "no creator" / "no
 * linked session" / "nothing, just stop" must go over the wire as null
 * rather than "". `event_at` needs the datetime-local -> UTC conversion the
 * draft's local-format string deferred until save.
 */
function buildCampaignPayload(draft: Draft): Record<string, unknown> {
  return {
    ...draft,
    coach_id: draft.coach_id || null,
    event_at: fromLocalInputValue(draft.event_at),
    event_session_id: draft.event_session_id || null,
    on_complete_campaign_id: draft.on_complete_campaign_id || null,
  };
}

function isEmailLike(value: string): boolean {
  const bare = value.split("<").pop()?.replace(">", "").trim() ?? value;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bare);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function asNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function CampaignSettingsPanel(props: {
  campaign: Campaign;
  readiness: Readiness;
  onSaved: (campaign: Campaign) => void;
  onRefresh: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { campaign, readiness, onSaved, onRefresh, onError, onNotice } = props;
  const hourOptions = useHourOptions();

  const [draft, setDraft] = useState<Draft>(() => toDraft(campaign));
  const [initial, setInitial] = useState<Draft>(() => toDraft(campaign));
  const [saving, setSaving] = useState(false);

  const [pendingActivate, setPendingActivate] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  const [options, setOptions] = useState<MarketingOptions | null>(null);
  const [optionsError, setOptionsError] = useState(false);

  const [chainTargets, setChainTargets] = useState<Campaign[] | null>(null);
  const [chainTargetsError, setChainTargetsError] = useState(false);

  const [runBusy, setRunBusy] = useState<"dry" | "send" | "sync" | null>(null);
  const [dryRunResult, setDryRunResult] = useState<Record<string, unknown> | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);

  // Reset the draft when the operator switches to a different campaign — not
  // when this same campaign's row happens to refresh underneath them.
  useEffect(() => {
    const next = toDraft(campaign);
    setDraft(next);
    setInitial(next);
    setDryRunResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id]);

  // Creators and lead sources, fetched once. A failed fetch degrades to a
  // disabled creator picker and an empty (but honest) lead-source list rather
  // than blocking the rest of the settings panel.
  useEffect(() => {
    let cancelled = false;
    marketingApi
      .options()
      .then((res) => {
        if (!cancelled) setOptions(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setOptionsError(true);
          onError(errorMessage(err, "Could not load creators and lead sources."));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every other campaign, for the "when this finishes" picker — fetched once,
  // same degrade-gracefully pattern as the creators/lead-sources fetch above.
  // `includeArchived: true` so a campaign already chained to one that has
  // since been archived still shows up correctly rather than looking blank.
  useEffect(() => {
    let cancelled = false;
    marketingApi
      .campaigns(true)
      .then((res) => {
        if (!cancelled) setChainTargets(res.campaigns);
      })
      .catch((err) => {
        if (!cancelled) {
          setChainTargetsError(true);
          onError(errorMessage(err, "Could not load campaigns to chain into."));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leadSources = options?.lead_sources ?? [];

  // Exclude the current campaign — chaining a campaign into itself would
  // enroll every finisher right back in, forever.
  const chainableCampaigns = useMemo(
    () => (chainTargets ?? []).filter((c) => c.id !== campaign.id),
    [chainTargets, campaign.id],
  );
  const chainTarget = useMemo(
    () => chainableCampaigns.find((c) => c.id === draft.on_complete_campaign_id) ?? null,
    [chainableCampaigns, draft.on_complete_campaign_id],
  );

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);

  const validationError = useMemo(() => {
    if (!draft.timezone.trim()) return "Timezone is required.";
    if (!Number.isFinite(draft.send_hour_local) || draft.send_hour_local < 0 || draft.send_hour_local > 23)
      return "Send hour must be between 0 and 23.";
    if (
      !Number.isFinite(draft.send_minute_local) ||
      draft.send_minute_local < 0 ||
      draft.send_minute_local > 59
    )
      return "Send minute must be between 0 and 59.";
    if (
      !Number.isFinite(draft.quiet_start_hour) ||
      draft.quiet_start_hour < 0 ||
      draft.quiet_start_hour > 23 ||
      !Number.isFinite(draft.quiet_end_hour) ||
      draft.quiet_end_hour < 0 ||
      draft.quiet_end_hour > 23
    )
      return "Quiet hours must be between 0 and 23.";
    if (draft.send_weekdays.length === 0) return "Pick at least one day of the week to send on.";
    if (
      draft.schedule_mode === "sequence" &&
      (!Number.isFinite(draft.default_delay_days) ||
        draft.default_delay_days < 0 ||
        draft.default_delay_days > 365)
    )
      return "Default delay must be between 0 and 365 days.";
    if (draft.from_email && !isEmailLike(draft.from_email))
      return "From email must contain a valid email address.";
    if (draft.reply_to && !isEmailLike(draft.reply_to))
      return "Reply-to must contain a valid email address.";
    if (!Number.isFinite(draft.daily_send_cap) || draft.daily_send_cap < 0)
      return "Daily send cap cannot be negative.";
    if (!Number.isFinite(draft.throttle_per_sec) || draft.throttle_per_sec < 0)
      return "Throttle per second cannot be negative.";
    if (draft.schedule_mode === "event") {
      if (
        !Number.isFinite(draft.event_duration_minutes) ||
        draft.event_duration_minutes < 0 ||
        draft.event_duration_minutes > 1440
      )
        return "Event duration must be between 0 and 1440 minutes.";
    }
    if (draft.schedule_mode === "evergreen") {
      if (!Number.isFinite(draft.email_gap_hours) || draft.email_gap_hours < 1 || draft.email_gap_hours > 1440)
        return "Minimum hours between emails must be between 1 and 1440.";
      if (!Number.isFinite(draft.sms_gap_hours) || draft.sms_gap_hours < 1 || draft.sms_gap_hours > 1440)
        return "Minimum hours between texts must be between 1 and 1440.";
      if (!Number.isFinite(draft.daily_budget_usd) || draft.daily_budget_usd < 0)
        return "Daily budget cannot be negative.";
      if (
        !Number.isFinite(draft.max_messages_per_contact) ||
        draft.max_messages_per_contact < 0 ||
        draft.max_messages_per_contact > 10_000
      )
        return "Max messages per contact must be between 0 and 10000.";
    }
    return null;
  }, [draft]);

  const toggleWeekday = (value: number) => {
    setDraft((d) => {
      const has = d.send_weekdays.includes(value);
      if (has && d.send_weekdays.length === 1) return d; // keep at least one day
      const send_weekdays = has
        ? d.send_weekdays.filter((v) => v !== value)
        : [...d.send_weekdays, value].sort((a, b) => a - b);
      return { ...d, send_weekdays };
    });
  };

  const toggleSource = (key: string) => {
    setDraft((d) => ({
      ...d,
      auto_enroll_sources: d.auto_enroll_sources.includes(key)
        ? d.auto_enroll_sources.filter((k) => k !== key)
        : [...d.auto_enroll_sources, key],
    }));
  };

  const toggleChainStatus = (value: string) => {
    setDraft((d) => ({
      ...d,
      chain_on_statuses: d.chain_on_statuses.includes(value)
        ? d.chain_on_statuses.filter((v) => v !== value)
        : [...d.chain_on_statuses, value],
    }));
  };

  const save = async () => {
    if (validationError) return;
    setSaving(true);
    try {
      const { campaign: updated } = await marketingApi.updateCampaign(campaign.id, buildCampaignPayload(draft));
      const next = toDraft(updated);
      setDraft(next);
      setInitial(next);
      onSaved(updated);
      onNotice("Campaign settings saved.");
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not save campaign settings."));
    } finally {
      setSaving(false);
    }
  };

  const applyStatus = async (status: "active" | "paused") => {
    setStatusBusy(true);
    try {
      const { campaign: updated } = await marketingApi.setCampaignStatus(campaign.id, status);
      onNotice(`${updated.name} is now ${status}.`);
      onSaved(updated);
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not update campaign status."));
    } finally {
      setStatusBusy(false);
      setPendingActivate(false);
    }
  };

  const runDryRun = async () => {
    setRunBusy("dry");
    try {
      const result = await marketingApi.tickCampaign(campaign.id, { dry_run: true });
      setDryRunResult(result);
    } catch (err) {
      onError(errorMessage(err, "Dry run failed."));
    } finally {
      setRunBusy(null);
    }
  };

  const runSendNow = async () => {
    setRunBusy("send");
    try {
      await marketingApi.tickCampaign(campaign.id, { dry_run: false });
      onNotice("Queued — due messages are sending in the background now.");
      onRefresh();
      setConfirmSend(false);
    } catch (err) {
      onError(errorMessage(err, "Could not start the send."));
    } finally {
      setRunBusy(null);
    }
  };

  const runSync = async () => {
    setRunBusy("sync");
    try {
      const result = await marketingApi.syncCampaign(campaign.id);
      const enrolled = asNumber(result.enrolled);
      const skipped = asNumber(result.skipped);
      onNotice(`Synced leads — enrolled ${enrolled}, skipped ${skipped}.`);
      onRefresh();
    } catch (err) {
      onError(errorMessage(err, "Could not sync leads."));
    } finally {
      setRunBusy(null);
    }
  };

  const canActivate = readiness.blockers.length === 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Status bar */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <StatusPill status={campaign.status} />
          </div>
          <div className="flex items-center gap-2">
            {campaign.status === "active" ? (
              <button
                type="button"
                onClick={() => void applyStatus("paused")}
                disabled={statusBusy}
                className={ghostButtonClass}
              >
                {statusBusy ? "Working…" : "Pause"}
              </button>
            ) : campaign.status !== "archived" ? (
              <button
                type="button"
                onClick={() => setPendingActivate(true)}
                disabled={!canActivate || statusBusy}
                title={canActivate ? undefined : "Resolve the blockers below first."}
                className={primaryButtonClass}
              >
                {campaign.status === "paused" ? "Resume" : "Activate"}
              </button>
            ) : null}
          </div>
        </div>
        {campaign.status === "archived" ? (
          <p className="mt-2 text-xs text-text-muted">This campaign is archived.</p>
        ) : null}
      </Card>

      {/* Readiness */}
      <Card title="Readiness">
        <div className="flex flex-col gap-2">
          {readiness.blockers.length > 0 ? (
            readiness.blockers.map((blocker, i) => <ErrorNote key={i} message={blocker} />)
          ) : (
            <InfoNote>
              Ready to activate — {readiness.enabled_steps} of {readiness.total_steps} step
              {readiness.total_steps === 1 ? "" : "s"} enabled,{" "}
              {readiness.audience_size.toLocaleString()} people reachable.
            </InfoNote>
          )}
          {readiness.warnings.map((warning, i) => (
            <WarnNote key={i}>{warning}</WarnNote>
          ))}
        </div>
      </Card>

      {/* Creator & schedule mode */}
      <Card title="Creator & schedule mode">
        <div className="flex flex-col gap-4">
          <Field
            label="Creator"
            hint="Controls which coach's name and brand appear in the copy, and — since several lead sources are coach-scoped — which leads get pulled in. Different creators run their webinars at different times, so give each one its own campaign."
          >
            <Select
              value={draft.coach_id}
              onChange={(e) => setDraft((d) => ({ ...d, coach_id: e.target.value }))}
              disabled={optionsError}
            >
              {optionsError ? (
                <option value="">Could not load creators</option>
              ) : (
                <>
                  <option value="">Platform-wide (no creator)</option>
                  {(options?.coaches ?? []).map((coach) => (
                    <option key={coach.id} value={coach.id}>
                      {coach.name}
                      {coach.handle ? ` (@${coach.handle})` : ""}
                    </option>
                  ))}
                </>
              )}
            </Select>
          </Field>

          <div className="flex flex-col gap-2">
            <span className={labelClass}>Schedule mode</span>
            {SCHEDULE_MODE_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5"
              >
                <input
                  type="radio"
                  name="schedule_mode"
                  className="mt-1"
                  checked={draft.schedule_mode === opt.value}
                  onChange={() => setDraft((d) => ({ ...d, schedule_mode: opt.value }))}
                />
                <span>
                  <span className="block text-sm font-medium text-text-primary">{opt.label}</span>
                  <span className="block text-[11px] leading-snug text-text-muted">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      </Card>

      {/* Schedule */}
      <Card title="Schedule">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Timezone" hint="An IANA name, like America/New_York.">
            <TextInput
              value={draft.timezone}
              onChange={(e) => setDraft((d) => ({ ...d, timezone: e.target.value }))}
              placeholder="America/New_York"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Send hour">
              <Select
                value={draft.send_hour_local}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, send_hour_local: Number(e.target.value) }))
                }
              >
                {hourOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Send minute">
              <TextInput
                type="number"
                min={0}
                max={59}
                value={draft.send_minute_local}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, send_minute_local: Number(e.target.value) }))
                }
              />
            </Field>
          </div>
          <Field
            label="Quiet start hour"
            hint="Federal rules require 8am–9pm in the recipient's local time. A due message waits rather than landing outside the window."
          >
            <Select
              value={draft.quiet_start_hour}
              onChange={(e) =>
                setDraft((d) => ({ ...d, quiet_start_hour: Number(e.target.value) }))
              }
            >
              {hourOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Quiet end hour">
            <Select
              value={draft.quiet_end_hour}
              onChange={(e) =>
                setDraft((d) => ({ ...d, quiet_end_hour: Number(e.target.value) }))
              }
            >
              {hourOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sends on" className="sm:col-span-2">
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((day) => {
                const active = draft.send_weekdays.includes(day.value);
                const isLast = active && draft.send_weekdays.length === 1;
                return (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => toggleWeekday(day.value)}
                    disabled={isLast}
                    title={isLast ? "At least one day must stay selected." : undefined}
                    className={`rounded-full px-3 py-1 text-xs font-medium disabled:opacity-60 ${
                      active
                        ? "bg-primary text-black"
                        : "border border-border-soft text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </Field>
          {draft.schedule_mode === "sequence" ? (
            <Field label="Default delay (days)" hint="0–365 days between steps by default.">
              <TextInput
                type="number"
                min={0}
                max={365}
                value={draft.default_delay_days}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, default_delay_days: Number(e.target.value) }))
                }
              />
            </Field>
          ) : null}
          {draft.schedule_mode !== "event" ? (
            <div className="flex flex-col gap-2 sm:col-span-2">
              <span className={labelClass}>Timing anchor</span>
              <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
                <input
                  type="radio"
                  name="send_anchor"
                  className="mt-1"
                  checked={draft.send_anchor === "enrollment"}
                  onChange={() => setDraft((d) => ({ ...d, send_anchor: "enrollment" }))}
                />
                <span>
                  <span className="block text-sm font-medium text-text-primary">
                    Recipient&apos;s signup hour
                  </span>
                  <span className="block text-[11px] leading-snug text-text-muted">
                    Each step goes out relative to the hour the recipient enrolled, in their own
                    timezone.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
                <input
                  type="radio"
                  name="send_anchor"
                  className="mt-1"
                  checked={draft.send_anchor === "local_time"}
                  onChange={() => setDraft((d) => ({ ...d, send_anchor: "local_time" }))}
                />
                <span>
                  <span className="block text-sm font-medium text-text-primary">
                    Fixed local time
                  </span>
                  <span className="block text-[11px] leading-snug text-text-muted">
                    Every step goes out at the same send hour/minute above, regardless of when
                    someone enrolled.
                  </span>
                </span>
              </label>
            </div>
          ) : null}
        </div>
      </Card>

      {draft.schedule_mode === "event" ? (
        <Card title="Event details">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Event date & time"
              hint="Stored as UTC; shown here in your browser's local time. Every step's offset is relative to this moment."
            >
              <TextInput
                type="datetime-local"
                value={draft.event_at}
                onChange={(e) => setDraft((d) => ({ ...d, event_at: e.target.value }))}
              />
            </Field>
            <Field label="Event URL">
              <TextInput
                value={draft.event_url}
                onChange={(e) => setDraft((d) => ({ ...d, event_url: e.target.value }))}
                placeholder="https://zoom.us/j/…"
              />
            </Field>
            <Field label="Duration (minutes)" hint="0–1440.">
              <TextInput
                type="number"
                min={0}
                max={1440}
                value={draft.event_duration_minutes}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, event_duration_minutes: Number(e.target.value) }))
                }
              />
            </Field>
            <Field
              label="Live session ID"
              hint="Link a coaching live session and attendance — and the no-show replay branch — resolves automatically from who actually turned up, instead of needing its own attendance tracking."
            >
              <TextInput
                value={draft.event_session_id}
                onChange={(e) => setDraft((d) => ({ ...d, event_session_id: e.target.value }))}
              />
            </Field>
          </div>
          <div className="mt-3">
            <WarnNote>
              Event reminders keep their exact moment — they are never pushed into quiet hours,
              because a &quot;15 minutes to go&quot; text delivered an hour later is worse than
              none. Any reminder that would land outside normal hours is named under Readiness
              above, in <span className="font-mono">readiness.warnings</span>.
            </WarnNote>
          </div>
        </Card>
      ) : null}

      {draft.schedule_mode === "evergreen" ? (
        <Card title="Evergreen rotation">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Email gap (hours)" hint="Minimum hours between emails to the same person.">
              <TextInput
                type="number"
                min={1}
                max={1440}
                value={draft.email_gap_hours}
                onChange={(e) => setDraft((d) => ({ ...d, email_gap_hours: Number(e.target.value) }))}
              />
            </Field>
            <Field label="SMS gap (hours)" hint="Minimum hours between texts to the same person.">
              <TextInput
                type="number"
                min={1}
                max={1440}
                value={draft.sms_gap_hours}
                onChange={(e) => setDraft((d) => ({ ...d, sms_gap_hours: Number(e.target.value) }))}
              />
            </Field>
            <Field
              label="Daily budget (USD)"
              hint="0 = no campaign-level ceiling — only the global carrier cap still applies."
            >
              <TextInput
                type="number"
                min={0}
                step="0.01"
                value={draft.daily_budget_usd}
                onChange={(e) => setDraft((d) => ({ ...d, daily_budget_usd: Number(e.target.value) }))}
              />
            </Field>
            <Field
              label="Max messages per contact"
              hint="0 = no limit — a contact who never converts keeps receiving messages indefinitely."
            >
              <TextInput
                type="number"
                min={0}
                max={10000}
                value={draft.max_messages_per_contact}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, max_messages_per_contact: Number(e.target.value) }))
                }
              />
            </Field>
          </div>
          <div className="mt-3">
            <InfoNote>
              Rotation rule: the message they have seen least often wins, then the heaviest
              weight, then step order — no randomness, so the same inputs always pick the same
              next message.
            </InfoNote>
          </div>
        </Card>
      ) : null}

      {/* Sending identity */}
      <Card title="Sending identity">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From name">
            <TextInput
              value={draft.from_name}
              onChange={(e) => setDraft((d) => ({ ...d, from_name: e.target.value }))}
              placeholder="FitFo"
            />
          </Field>
          <Field label="From email">
            <TextInput
              value={draft.from_email}
              onChange={(e) => setDraft((d) => ({ ...d, from_email: e.target.value }))}
              placeholder="coach@fitfo.app"
            />
          </Field>
          <Field label="Reply-to">
            <TextInput
              value={draft.reply_to}
              onChange={(e) => setDraft((d) => ({ ...d, reply_to: e.target.value }))}
              placeholder="support@fitfo.app"
            />
          </Field>
          <Field label="SMS from number">
            <TextInput
              value={draft.sms_from_number}
              onChange={(e) => setDraft((d) => ({ ...d, sms_from_number: e.target.value }))}
              placeholder="+19175551234"
            />
          </Field>
        </div>
      </Card>

      {/* Throttles */}
      <Card title="Throttles">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Daily send cap" hint="0 = use the global daily cap.">
            <TextInput
              type="number"
              min={0}
              value={draft.daily_send_cap}
              onChange={(e) =>
                setDraft((d) => ({ ...d, daily_send_cap: Number(e.target.value) }))
              }
            />
          </Field>
          <Field label="Throttle per second" hint="0 = use the channel's default pacing.">
            <TextInput
              type="number"
              min={0}
              step="0.1"
              value={draft.throttle_per_sec}
              onChange={(e) =>
                setDraft((d) => ({ ...d, throttle_per_sec: Number(e.target.value) }))
              }
            />
          </Field>
        </div>
      </Card>

      {/* Enrollment */}
      <Card title="Enrollment">
        <div className="flex flex-col gap-3">
          <Toggle
            checked={draft.auto_enroll}
            onChange={(next) => setDraft((d) => ({ ...d, auto_enroll: next }))}
            label="Auto-enroll"
            hint="New leads join automatically while the campaign runs."
          />
          <div className="rounded-xl border border-border-soft px-3 py-2.5">
            <span className={labelClass}>Auto-enroll sources</span>
            <div className="mt-2 flex flex-col gap-1.5">
              {leadSources.length === 0 ? (
                <span className="text-xs text-text-muted">
                  {optionsError ? "Could not load lead sources." : "Loading lead sources…"}
                </span>
              ) : (
                leadSources.map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-center gap-2 text-sm text-text-secondary"
                  >
                    <input
                      type="checkbox"
                      disabled={!draft.auto_enroll}
                      checked={draft.auto_enroll_sources.includes(opt.key)}
                      onChange={() => toggleSource(opt.key)}
                    />
                    {opt.label}
                    {opt.coach_scoped ? (
                      <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
                        coach-scoped
                      </span>
                    ) : null}
                  </label>
                ))
              )}
            </div>
            {!draft.auto_enroll ? (
              <p className="mt-1.5 text-[11px] text-text-muted">
                Turn on auto-enroll to choose which lead sources feed this campaign
                automatically.
              </p>
            ) : null}
            {/* A coach-scoped source with no creator picked has nothing to scope
                by, so it would pull every creator's leads onto this campaign. */}
            {!draft.coach_id &&
            leadSources.some((opt) => opt.coach_scoped && draft.auto_enroll_sources.includes(opt.key)) ? (
              <div className="mt-2">
                <WarnNote>
                  No creator is selected above, so the coach-scoped source(s) checked here would
                  pull every creator&apos;s leads instead of just one.
                </WarnNote>
              </div>
            ) : null}
          </div>
          <Toggle
            checked={draft.exclude_customers}
            onChange={(next) => setDraft((d) => ({ ...d, exclude_customers: next }))}
            label="Exclude customers"
            hint="Never cold-pitch someone who has ever bought."
          />
          <Toggle
            checked={draft.stop_on_conversion}
            onChange={(next) => setDraft((d) => ({ ...d, stop_on_conversion: next }))}
            label="Stop on conversion"
            hint="Stop the sequence for anyone who becomes a paying customer mid-way."
          />
        </div>
      </Card>

      {/* Chaining */}
      <Card title="When this campaign finishes">
        <div className="flex flex-col gap-3">
          <Field
            label="Then enroll them in"
            hint="Hands a finished contact straight to another campaign — the standard case is a drip ending into the evergreen rotation, so nobody has to notice and move them by hand."
          >
            <Select
              value={draft.on_complete_campaign_id}
              onChange={(e) =>
                setDraft((d) => ({ ...d, on_complete_campaign_id: e.target.value }))
              }
              disabled={chainTargetsError}
            >
              <option value="">Nothing, just stop</option>
              {chainTargetsError ? (
                <option value="" disabled>
                  Could not load campaigns
                </option>
              ) : (
                chainableCampaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.status}
                  </option>
                ))
              )}
            </Select>
          </Field>

          {chainTarget && (chainTarget.status === "draft" || chainTarget.status === "paused") ? (
            <WarnNote>
              {chainTarget.name} is currently {chainTarget.status}. Contacts will still be
              enrolled into it when they chain over, but nothing will send until it is activated.
            </WarnNote>
          ) : null}

          {draft.on_complete_campaign_id ? (
            <div className="rounded-xl border border-border-soft px-3 py-2.5">
              <span className={labelClass}>Chain on these outcomes</span>
              <div className="mt-2 flex flex-col gap-1.5">
                {CHAIN_STATUS_OPTIONS.map((opt) => (
                  <label key={opt.value} className="flex items-start gap-2 text-sm text-text-secondary">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={draft.chain_on_statuses.includes(opt.value)}
                      onChange={() => toggleChainStatus(opt.value)}
                    />
                    <span>
                      <span className="block text-text-primary">{opt.label}</span>
                      <span className="block text-[11px] leading-snug text-text-muted">
                        {opt.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {draft.chain_on_statuses.length === 0 ? (
                <p className="mt-1.5 text-[11px] text-text-muted">
                  Nothing checked — saving falls back to Completed only.
                </p>
              ) : null}
              {draft.chain_on_statuses.some((s) => CHAIN_RISK_STATUSES.has(s)) ? (
                <div className="mt-2">
                  <WarnNote>
                    Chaining on Unsubscribed or Failed enrolls people who opted out or whose
                    messages bounced into another campaign — that is a real deliverability and
                    trust problem, not just an edge case. Leave these off unless you have a
                    specific reason to re-approach them.
                  </WarnNote>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>

      {/* Run now */}
      <Card title="Run now">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runDryRun()}
            disabled={runBusy !== null}
            className={ghostButtonClass}
          >
            {runBusy === "dry" ? "Running…" : "Dry run"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmSend(true)}
            disabled={runBusy !== null}
            className={primaryButtonClass}
          >
            Send due messages now
          </button>
          <button
            type="button"
            onClick={() => void runSync()}
            disabled={runBusy !== null}
            className={ghostButtonClass}
          >
            <span className="inline-flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              {runBusy === "sync" ? "Syncing…" : "Sync leads now"}
            </span>
          </button>
        </div>
        {dryRunResult ? (
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Metric label="Considered" value={asNumber(dryRunResult.considered)} />
            <Metric label="Would send" value={asNumber(dryRunResult.would_send)} tone="good" />
            <Metric label="Completed" value={asNumber(dryRunResult.completed)} />
            <Metric
              label="Skipped"
              value={
                asNumber(dryRunResult.skipped_window) +
                asNumber(dryRunResult.skipped_suppressed) +
                asNumber(dryRunResult.skipped_converted) +
                asNumber(dryRunResult.skipped_stale)
              }
              sub={`window ${asNumber(dryRunResult.skipped_window)} · suppressed ${asNumber(
                dryRunResult.skipped_suppressed,
              )} · converted ${asNumber(dryRunResult.skipped_converted)} · stale ${asNumber(
                dryRunResult.skipped_stale,
              )}`}
              tone={dryRunResult.capped ? "warn" : "default"}
            />
          </div>
        ) : null}
        {dryRunResult?.capped ? (
          <WarnNote>The daily send cap would stop this tick before everything went out.</WarnNote>
        ) : null}
      </Card>

      {dirty ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/40 bg-surface-raised px-4 py-3 shadow-lg">
          <p className="text-xs text-text-secondary">
            {validationError ?? "Unsaved changes."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDraft(initial)}
              disabled={saving}
              className={ghostButtonClass}
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || Boolean(validationError)}
              className={primaryButtonClass}
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmModal
        open={pendingActivate}
        title={`${campaign.status === "paused" ? "Resume" : "Activate"} ${campaign.name}?`}
        confirmLabel={campaign.status === "paused" ? "Resume" : "Activate"}
        requirePhrase={campaign.name}
        busy={statusBusy}
        onConfirm={() => void applyStatus("active")}
        onCancel={() => setPendingActivate(false)}
      >
        <p>This starts sending real messages. It is the button that starts spending money.</p>
        <p>
          <span className="font-semibold text-text-primary">
            {readiness.audience_size.toLocaleString()}
          </span>{" "}
          people reachable on{" "}
          <span className="font-semibold text-text-primary">
            {readiness.channels.length ? readiness.channels.join(", ") : "no channels yet"}
          </span>
          .
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={confirmSend}
        title="Send due messages now?"
        confirmLabel="Send now"
        danger
        busy={runBusy === "send"}
        onConfirm={() => void runSendNow()}
        onCancel={() => setConfirmSend(false)}
      >
        <p>This sends real messages to everyone currently due right now. It cannot be undone.</p>
      </ConfirmModal>
    </div>
  );
}
