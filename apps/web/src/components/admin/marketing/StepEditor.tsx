"use client";

/**
 * The full editor for a single step: content, timing, offer, and status,
 * with the live server-rendered preview alongside.
 *
 * The draft here only re-syncs from `props.step` when the step's `id`
 * changes (see the effect below) — a background refresh of the same step
 * must never clobber whatever the operator is mid-typing.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { marketingApi } from "./api";
import type {
  AudienceFilter,
  Campaign,
  DiscountScope,
  MessageStats,
  PromoMode,
  Step,
  TestRecipient,
  MergeTag,
} from "./types";
import { BlockEditor } from "./BlockEditor";
import { EmailPreview } from "./EmailPreview";
import {
  ConfirmModal,
  EmptyState,
  ErrorNote,
  Field,
  Select,
  TextArea,
  TextInput,
  Toggle,
  WarnNote,
  cardClass,
  cardTitleClass,
  dangerButtonClass,
  ghostButtonClass,
  labelClass,
  primaryButtonClass,
  useDebounced,
  useHourOptions,
} from "./ui";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, m) => m);
const HOUR_DEFAULT = "__default__";
const MINUTE_DEFAULT = "__default__";

const AUDIENCE_FILTER_LABEL: Record<AudienceFilter, string> = {
  all: "Everyone",
  attended: "Attended",
  no_show: "Did not attend (replay)",
  not_converted: "Not yet a customer",
};

type OffsetUnit = "minutes" | "hours" | "days";
const OFFSET_UNIT_MINUTES: Record<OffsetUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** Best whole unit for displaying a saved offset, e.g. 1440 -> "1 day". */
function unitizeMinutes(totalAbsMinutes: number): { magnitude: number; unit: OffsetUnit } {
  if (totalAbsMinutes > 0 && totalAbsMinutes % 1440 === 0) {
    return { magnitude: totalAbsMinutes / 1440, unit: "days" };
  }
  if (totalAbsMinutes > 0 && totalAbsMinutes % 60 === 0) {
    return { magnitude: totalAbsMinutes / 60, unit: "hours" };
  }
  return { magnitude: totalAbsMinutes, unit: "minutes" };
}

function formatClockStamp(date: Date): string {
  const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
  const month = date.toLocaleDateString(undefined, { month: "short" });
  const hour12 = ((date.getHours() + 11) % 12) + 1;
  const ampm = date.getHours() < 12 ? "am" : "pm";
  return `${weekday} ${date.getDate()} ${month}, ${hour12}:${String(date.getMinutes()).padStart(2, "0")}${ampm}`;
}

function describeDuration(totalMinutes: number): string {
  if (totalMinutes === 0) return "0 minutes";
  if (totalMinutes % 1440 === 0) {
    const days = totalMinutes / 1440;
    return `${days} day${days === 1 ? "" : "s"}`;
  }
  if (totalMinutes % 60 === 0) {
    const hours = totalMinutes / 60;
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  return `${totalMinutes} minute${totalMinutes === 1 ? "" : "s"}`;
}

/** "Tue 12 Aug, 1:00pm — 1 hour before", computed in the browser's local time. */
function formatOffsetPreview(eventAtIso: string, offsetMinutes: number): string {
  const eventAt = new Date(eventAtIso);
  if (Number.isNaN(eventAt.getTime())) return "";
  const target = new Date(eventAt.getTime() + offsetMinutes * 60_000);
  const stamp = formatClockStamp(target);
  if (offsetMinutes === 0) return `${stamp} — goes live`;
  return `${stamp} — ${describeDuration(Math.abs(offsetMinutes))} ${offsetMinutes < 0 ? "before" : "after"}`;
}

const TABS = [
  { key: "content", label: "Content" },
  { key: "timing", label: "Timing" },
  { key: "offer", label: "Offer" },
  { key: "status", label: "Status" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const PROMO_MODE_COPY: Record<PromoMode, string> = {
  none: "No offer is attached to this step — the promo block and CTA still work, they just won't carry a code.",
  derived: "A unique code generated for this campaign, un-guessable and revocable.",
  fixed: "A code you already created.",
};

const DISCOUNT_SCOPE_LABEL: Record<DiscountScope, string> = {
  first_month: "First month only",
  forever: "Every renewal",
  one_time: "One-time",
};

// Only these are sent back on save — id/campaign_id/step_index/offer/message
// are server-owned, and echoing stale computed fields back risks clobbering
// them with whatever this draft last saw.
const EDITABLE_STEP_FIELDS: readonly (keyof Step)[] = [
  "name",
  "delay_days",
  "send_hour_local",
  "send_minute_local",
  "subject",
  "preheader",
  "blocks",
  "html_override",
  "text_override",
  "sms_body",
  "sms_message_type",
  "sms_media_urls",
  "promo_mode",
  "promo_code_fixed",
  "discount_percent",
  "discount_amount_usd",
  "trial_days",
  "discount_scope",
  "promo_expires_days",
  "cta_label",
  "cta_url",
  "status",
  "settings",
  // 236 — event offsets and evergreen rotation.
  "offset_minutes",
  "audience_filter",
  "weight",
  "angle",
  "cooldown_days",
];

function buildStepPayload(step: Step): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const key of EDITABLE_STEP_FIELDS) {
    payload[key] = step[key];
  }
  return payload;
}

export function StepEditor(props: {
  campaign: Campaign;
  step: Step;
  mergeTags: MergeTag[];
  testRecipients: TestRecipient[];
  onSaved: (step: Step) => void;
  onDeleted: (stepId: string) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const { campaign, step, mergeTags, testRecipients, onSaved, onDeleted, onError, onNotice } = props;

  const [draft, setDraft] = useState<Step>(step);
  const savedRef = useRef<Step>(step);
  const stepIdRef = useRef(step.id);
  const [activeTab, setActiveTab] = useState<TabKey>("content");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Display-only preference for the event-offset editor: minutes/hours/days
  // is not itself stored, only the resulting offset_minutes integer is.
  const [offsetUnit, setOffsetUnit] = useState<OffsetUnit>(
    () => unitizeMinutes(Math.abs(step.offset_minutes ?? 0)).unit,
  );

  useEffect(() => {
    if (step.id !== stepIdRef.current) {
      stepIdRef.current = step.id;
      savedRef.current = step;
      setDraft(step);
      setActiveTab("content");
      setAdvancedOpen(false);
      setOffsetUnit(unitizeMinutes(Math.abs(step.offset_minutes ?? 0)).unit);
    }
  }, [step]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(savedRef.current), [draft]);
  const hourOptions = useHourOptions();

  const patch = (partial: Partial<Step>) => setDraft((prev) => ({ ...prev, ...partial }));

  // Angles already in use on this campaign's other steps, offered as
  // <datalist> suggestions so reporting groups the same argument under one
  // label instead of "social_proof" vs "social proof" vs "socialproof".
  const [siblingSteps, setSiblingSteps] = useState<{ id: string; angle?: string | null }[]>([]);
  useEffect(() => {
    if (campaign.schedule_mode !== "evergreen") return;
    let cancelled = false;
    marketingApi
      .steps(campaign.id)
      .then((res) => {
        if (!cancelled) setSiblingSteps(res.steps.map((s) => ({ id: s.id, angle: s.angle })));
      })
      .catch(() => {
        // Suggestions are a convenience; a failed fetch just means an empty
        // datalist rather than a broken editor.
      });
    return () => {
      cancelled = true;
    };
  }, [campaign.id, campaign.schedule_mode]);

  const angleSuggestions = useMemo(
    () =>
      Array.from(
        new Set(
          siblingSteps
            .filter((s) => s.id !== draft.id)
            .map((s) => (s.angle ?? "").trim())
            .filter(Boolean),
        ),
      ).sort(),
    [siblingSteps, draft.id],
  );

  // Offset editor derived state: the unit is a display preference (above),
  // the magnitude and direction are always derived from offset_minutes so
  // discarding a draft can't leave the editor showing a stale amount.
  const offsetAbsMinutes = Math.abs(draft.offset_minutes ?? 0);
  const offsetDirection: "before" | "after" = (draft.offset_minutes ?? 0) < 0 ? "before" : "after";
  const offsetMagnitude = offsetAbsMinutes / OFFSET_UNIT_MINUTES[offsetUnit];

  const applyOffset = (magnitude: number, unit: OffsetUnit, direction: "before" | "after") => {
    const minutes = Math.round((Number.isFinite(magnitude) ? magnitude : 0) * OFFSET_UNIT_MINUTES[unit]);
    patch({ offset_minutes: direction === "before" ? -minutes : minutes });
  };

  const onOffsetUnitChange = (unit: OffsetUnit) => {
    // Reinterpret the same displayed number in the new unit rather than
    // trying to preserve the total duration — "2" stays "2" whether it was
    // hours or is now days.
    applyOffset(offsetMagnitude, unit, offsetDirection);
    setOffsetUnit(unit);
  };

  const validationError = useMemo(() => {
    if (campaign.schedule_mode === "event" && draft.offset_minutes !== null && draft.offset_minutes !== undefined) {
      if (draft.offset_minutes < -43_200 || draft.offset_minutes > 43_200) {
        return "Offset must be within 30 days of the event (±43200 minutes).";
      }
    }
    if (campaign.schedule_mode === "evergreen") {
      if (!Number.isFinite(draft.weight) || draft.weight < 0 || draft.weight > 100) {
        return "Weight must be between 0 and 100.";
      }
      if (!Number.isFinite(draft.cooldown_days) || draft.cooldown_days < 0 || draft.cooldown_days > 3650) {
        return "Cooldown must be between 0 and 3650 days.";
      }
    }
    return null;
  }, [campaign.schedule_mode, draft.offset_minutes, draft.weight, draft.cooldown_days]);

  const save = async () => {
    if (validationError) return;
    setSaving(true);
    try {
      const { step: saved } = await marketingApi.updateStep(draft.id, buildStepPayload(draft));
      savedRef.current = saved;
      setDraft(saved);
      onSaved(saved);
      onNotice("Step saved.");
    } catch (err) {
      onError(errorMessage(err, "Could not save this step."));
    } finally {
      setSaving(false);
    }
  };

  const discard = () => setDraft(savedRef.current);

  const doDelete = async () => {
    setDeleting(true);
    try {
      await marketingApi.deleteStep(draft.id);
      onDeleted(draft.id);
      onNotice("Step deleted.");
    } catch (err) {
      onError(errorMessage(err, "Could not delete this step."));
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  // ---- sms segment counter ----
  const debouncedSmsBody = useDebounced(draft.sms_body ?? "", 400);
  const [smsStats, setSmsStats] = useState<MessageStats | null>(null);

  useEffect(() => {
    if (draft.channel !== "sms") return;
    const body = debouncedSmsBody.trim();
    if (!body) {
      setSmsStats(null);
      return;
    }
    let cancelled = false;
    marketingApi
      .estimate({ body, message_type: draft.sms_message_type })
      .then((res) => {
        if (!cancelled) setSmsStats(res.message);
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not estimate SMS segments."));
      });
    return () => {
      cancelled = true;
    };
  }, [draft.channel, debouncedSmsBody, draft.sms_message_type, onError]);

  // ---- send test ----
  const [testMode, setTestMode] = useState<"recipient" | "custom">("recipient");
  const [testRecipientId, setTestRecipientId] = useState(testRecipients[0]?.id ?? "");
  const [testCustom, setTestCustom] = useState("");
  const [testSending, setTestSending] = useState(false);

  useEffect(() => {
    if (testRecipients.length && !testRecipients.some((r) => r.id === testRecipientId)) {
      setTestRecipientId(testRecipients[0].id);
    }
  }, [testRecipients, testRecipientId]);

  const sendTest = async () => {
    let email: string | undefined;
    let phone: string | undefined;
    if (testMode === "recipient") {
      const recipient = testRecipients.find((r) => r.id === testRecipientId);
      if (!recipient) {
        onError("Pick a test recipient first.");
        return;
      }
      if (draft.channel === "email") email = recipient.email ?? undefined;
      else phone = recipient.phone ?? undefined;
      if (!email && !phone) {
        onError(`This recipient has no ${draft.channel === "email" ? "email address" : "phone number"} on file.`);
        return;
      }
    } else {
      const value = testCustom.trim();
      if (!value) {
        onError("Enter an address or number to send the test to.");
        return;
      }
      if (draft.channel === "email") email = value;
      else phone = value;
    }
    setTestSending(true);
    try {
      const result = await marketingApi.testSend({ campaign_id: campaign.id, step_id: draft.id, email, phone });
      onNotice(`Test sent to ${result.recipient}.`);
    } catch (err) {
      onError(errorMessage(err, "Test send failed."));
    } finally {
      setTestSending(false);
    }
  };

  const showDiscountFields = draft.promo_mode !== "none";

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
        <div className="inline-flex w-fit rounded-xl border border-border p-1">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                activeTab === tab.key ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "content" ? (
          <div className={cardClass}>
            {draft.channel === "email" ? (
              <div className="flex flex-col gap-4">
                <Field label="Subject">
                  <TextInput value={draft.subject ?? ""} onChange={(e) => patch({ subject: e.target.value })} placeholder="Your streak is waiting" />
                </Field>
                <Field label="Preheader" hint="The preview snippet shown next to the subject in an inbox.">
                  <TextInput value={draft.preheader ?? ""} onChange={(e) => patch({ preheader: e.target.value })} />
                </Field>

                <BlockEditor blocks={draft.blocks} onChange={(blocks) => patch({ blocks })} mergeTags={mergeTags} />

                <div className="rounded-xl border border-border-soft">
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((o) => !o)}
                    className="flex w-full items-center justify-between px-3 py-2.5 text-left"
                  >
                    <span className="text-sm font-medium text-text-primary">Advanced: raw HTML override</span>
                    {advancedOpen ? (
                      <ChevronUp className="h-4 w-4 text-text-muted" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-text-muted" />
                    )}
                  </button>
                  {advancedOpen ? (
                    <div className="flex flex-col gap-3 border-t border-border-soft p-3">
                      <WarnNote>
                        Setting an HTML override replaces the rendered blocks entirely — the visual editor above stops
                        being used for this step&apos;s send.
                      </WarnNote>
                      <Field label="HTML override">
                        <TextArea
                          rows={8}
                          value={draft.html_override ?? ""}
                          onChange={(e) => patch({ html_override: e.target.value || null })}
                          className="font-mono text-xs"
                        />
                      </Field>
                      <Field label="Plain-text override">
                        <TextArea
                          rows={4}
                          value={draft.text_override ?? ""}
                          onChange={(e) => patch({ text_override: e.target.value || null })}
                          className="font-mono text-xs"
                        />
                      </Field>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <Field label="Message">
                  <TextArea
                    rows={5}
                    value={draft.sms_body ?? ""}
                    onChange={(e) => patch({ sms_body: e.target.value })}
                    placeholder="FitFo: … Reply STOP to opt out."
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => patch({ sms_body: `FitFo: ${draft.sms_body ?? ""}` })}
                    className={ghostButtonClass}
                  >
                    + &quot;FitFo: &quot; prefix
                  </button>
                  <button
                    type="button"
                    onClick={() => patch({ sms_body: `${(draft.sms_body ?? "").trimEnd()} Reply STOP to opt out.` })}
                    className={ghostButtonClass}
                  >
                    + STOP opt-out suffix
                  </button>
                </div>

                {smsStats ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
                    <span>{smsStats.characters} chars</span>
                    <span>{smsStats.encoding} encoding</span>
                    <span>
                      {smsStats.segments} segment{smsStats.segments === 1 ? "" : "s"}
                    </span>
                    <span>{smsStats.chars_until_next_segment} chars until next segment</span>
                  </div>
                ) : null}
                {smsStats && smsStats.non_gsm_characters.length > 0 ? (
                  <WarnNote>
                    Non-GSM characters: {smsStats.non_gsm_characters.join(" ")} — one unicode character cuts the
                    per-segment budget from 160 to 70 and roughly doubles cost.
                  </WarnNote>
                ) : null}

                <Field label="Message type" hint="Auto picks the cheapest deliverable option for each recipient's carrier.">
                  <Select
                    value={draft.sms_message_type}
                    onChange={(e) => patch({ sms_message_type: e.target.value as Step["sms_message_type"] })}
                  >
                    <option value="auto">Auto (recommended)</option>
                    <option value="sms">SMS</option>
                    <option value="mms">MMS</option>
                    <option value="rcs">RCS</option>
                  </Select>
                </Field>
              </div>
            )}
          </div>
        ) : null}

        {activeTab === "timing" ? (
          <div className={cardClass}>
            {campaign.schedule_mode === "event" ? (
              <div className="flex flex-col gap-4">
                <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={draft.offset_minutes === null || draft.offset_minutes === undefined}
                    // A null offset means "on registration", not "at the event": a
                    // registrant who signs up 20 minutes before the webinar still
                    // needs their confirmation, which an offset of 0 would not give
                    // them (0 means the exact moment the event goes live).
                    onChange={(e) => patch({ offset_minutes: e.target.checked ? null : 0 })}
                  />
                  <span>
                    <span className="block text-sm font-medium text-text-primary">
                      Send on registration instead
                    </span>
                    <span className="block text-[11px] leading-snug text-text-muted">
                      Fires the moment somebody registers, however long before the event that is.
                    </span>
                  </span>
                </label>

                <div className="grid grid-cols-3 gap-3">
                  <Field label="Amount">
                    <TextInput
                      type="number"
                      step="any"
                      disabled={draft.offset_minutes === null || draft.offset_minutes === undefined}
                      value={draft.offset_minutes === null || draft.offset_minutes === undefined ? "" : offsetMagnitude}
                      onChange={(e) => applyOffset(Number(e.target.value), offsetUnit, offsetDirection)}
                    />
                  </Field>
                  <Field label="Unit">
                    <Select
                      disabled={draft.offset_minutes === null || draft.offset_minutes === undefined}
                      value={offsetUnit}
                      onChange={(e) => onOffsetUnitChange(e.target.value as OffsetUnit)}
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </Select>
                  </Field>
                  <Field label="When">
                    <Select
                      disabled={draft.offset_minutes === null || draft.offset_minutes === undefined}
                      value={offsetDirection}
                      onChange={(e) => applyOffset(offsetMagnitude, offsetUnit, e.target.value as "before" | "after")}
                    >
                      <option value="before">Before</option>
                      <option value="after">After</option>
                    </Select>
                  </Field>
                </div>

                {validationError ? <ErrorNote message={validationError} /> : null}

                {campaign.event_at ? (
                  <p className="text-xs text-text-muted">
                    {draft.offset_minutes === null || draft.offset_minutes === undefined
                      ? "Sends immediately when the registrant signs up."
                      : formatOffsetPreview(campaign.event_at, draft.offset_minutes)}
                  </p>
                ) : (
                  <p className="text-xs text-text-muted">
                    Set the event date on the campaign to see the exact send time.
                  </p>
                )}

                <Field
                  label="Audience"
                  hint={`${AUDIENCE_FILTER_LABEL.no_show} only fires once the event has started.`}
                >
                  <Select
                    value={draft.audience_filter}
                    onChange={(e) => patch({ audience_filter: e.target.value as AudienceFilter })}
                  >
                    {(Object.keys(AUDIENCE_FILTER_LABEL) as AudienceFilter[]).map((key) => (
                      <option key={key} value={key}>
                        {AUDIENCE_FILTER_LABEL[key]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            ) : campaign.schedule_mode === "evergreen" ? (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Weight" hint="Relative pick frequency, 0–100. 0 removes this message from rotation.">
                    <TextInput
                      type="number"
                      min={0}
                      max={100}
                      value={draft.weight}
                      onChange={(e) => patch({ weight: Number(e.target.value) })}
                    />
                  </Field>
                  <Field
                    label="Cooldown (days)"
                    hint="0–3650 — days before this exact message may go to the same person again."
                  >
                    <TextInput
                      type="number"
                      min={0}
                      max={3650}
                      value={draft.cooldown_days}
                      onChange={(e) => patch({ cooldown_days: Number(e.target.value) })}
                    />
                  </Field>
                </div>

                {validationError ? <ErrorNote message={validationError} /> : null}

                <Field
                  label="Angle"
                  hint="Labels what this message argues, so reporting can compare kinds of message rather than just individual steps."
                >
                  <TextInput
                    value={draft.angle ?? ""}
                    onChange={(e) => patch({ angle: e.target.value || null })}
                    list="step-angle-suggestions"
                    placeholder="social_proof"
                  />
                  <datalist id="step-angle-suggestions">
                    {angleSuggestions.map((angle) => (
                      <option key={angle} value={angle} />
                    ))}
                  </datalist>
                </Field>

                <Field
                  label="Audience"
                  hint={`${AUDIENCE_FILTER_LABEL.no_show} only fires once the event has started.`}
                >
                  <Select
                    value={draft.audience_filter}
                    onChange={(e) => patch({ audience_filter: e.target.value as AudienceFilter })}
                  >
                    {(Object.keys(AUDIENCE_FILTER_LABEL) as AudienceFilter[]).map((key) => (
                      <option key={key} value={key}>
                        {AUDIENCE_FILTER_LABEL[key]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <Field
                  label="Delay (days)"
                  hint={`Days after the previous step; blank uses the campaign default of ${campaign.default_delay_days}.`}
                >
                  <TextInput
                    type="number"
                    min={0}
                    value={draft.delay_days ?? ""}
                    onChange={(e) => patch({ delay_days: e.target.value === "" ? null : Number(e.target.value) })}
                  />
                </Field>

                <div className="grid grid-cols-2 gap-3">
                  <Field label="Send hour override">
                    <Select
                      value={draft.send_hour_local === null || draft.send_hour_local === undefined ? HOUR_DEFAULT : String(draft.send_hour_local)}
                      onChange={(e) =>
                        patch({ send_hour_local: e.target.value === HOUR_DEFAULT ? null : Number(e.target.value) })
                      }
                    >
                      <option value={HOUR_DEFAULT}>
                        Use campaign default ({hourOptions[campaign.send_hour_local]?.label ?? campaign.send_hour_local})
                      </option>
                      {hourOptions.map((h) => (
                        <option key={h.value} value={h.value}>
                          {h.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Send minute override">
                    <Select
                      value={
                        draft.send_minute_local === null || draft.send_minute_local === undefined
                          ? MINUTE_DEFAULT
                          : String(draft.send_minute_local)
                      }
                      onChange={(e) =>
                        patch({ send_minute_local: e.target.value === MINUTE_DEFAULT ? null : Number(e.target.value) })
                      }
                    >
                      <option value={MINUTE_DEFAULT}>
                        Use campaign default (:{String(campaign.send_minute_local).padStart(2, "0")})
                      </option>
                      {MINUTE_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          :{String(m).padStart(2, "0")}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {activeTab === "offer" ? (
          <div className={cardClass}>
            <div className="flex flex-col gap-4">
              <Field label="Promo mode">
                <Select value={draft.promo_mode} onChange={(e) => patch({ promo_mode: e.target.value as PromoMode })}>
                  <option value="none">None</option>
                  <option value="derived">Derived</option>
                  <option value="fixed">Fixed</option>
                </Select>
              </Field>
              <p className="-mt-2 text-[11px] leading-relaxed text-text-muted">{PROMO_MODE_COPY[draft.promo_mode]}</p>

              {showDiscountFields ? (
                <div className="flex flex-col gap-4 rounded-xl border border-border-soft p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Discount %">
                      <TextInput
                        type="number"
                        min={0}
                        max={100}
                        value={draft.discount_percent ?? ""}
                        onChange={(e) =>
                          patch({ discount_percent: e.target.value === "" ? null : Number(e.target.value) })
                        }
                      />
                    </Field>
                    <Field label="Trial days">
                      <TextInput
                        type="number"
                        min={0}
                        value={draft.trial_days ?? ""}
                        onChange={(e) => patch({ trial_days: e.target.value === "" ? null : Number(e.target.value) })}
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Discount scope">
                      <Select
                        value={draft.discount_scope}
                        onChange={(e) => patch({ discount_scope: e.target.value as DiscountScope })}
                      >
                        {(Object.keys(DISCOUNT_SCOPE_LABEL) as DiscountScope[]).map((scope) => (
                          <option key={scope} value={scope}>
                            {DISCOUNT_SCOPE_LABEL[scope]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Expires after (days)" hint="Blank never expires.">
                      <TextInput
                        type="number"
                        min={0}
                        value={draft.promo_expires_days ?? ""}
                        onChange={(e) =>
                          patch({ promo_expires_days: e.target.value === "" ? null : Number(e.target.value) })
                        }
                      />
                    </Field>
                  </div>
                  {draft.promo_mode === "fixed" ? (
                    <Field label="Fixed promo code">
                      <TextInput
                        value={draft.promo_code_fixed ?? ""}
                        onChange={(e) => patch({ promo_code_fixed: e.target.value })}
                        className="font-mono"
                      />
                    </Field>
                  ) : null}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <Field label="CTA label">
                  <TextInput value={draft.cta_label ?? ""} onChange={(e) => patch({ cta_label: e.target.value })} />
                </Field>
                <Field label="CTA URL">
                  <TextInput value={draft.cta_url ?? ""} onChange={(e) => patch({ cta_url: e.target.value })} />
                </Field>
              </div>

              {draft.offer ? (
                <div className="rounded-xl border border-border-soft px-3 py-2.5 text-xs text-text-secondary">
                  <p className="font-medium text-text-primary">{draft.offer.summary || "No offer summary yet."}</p>
                  {draft.offer.code ? <p className="mt-1 font-mono text-text-muted">{draft.offer.code}</p> : null}
                  {draft.offer.terms ? <p className="mt-1 text-text-muted">{draft.offer.terms}</p> : null}
                </div>
              ) : null}
              {draft.offer?.warning ? <WarnNote>{draft.offer.warning}</WarnNote> : null}
            </div>
          </div>
        ) : null}

        {activeTab === "status" ? (
          <div className={cardClass}>
            <Toggle
              checked={draft.status === "enabled"}
              onChange={(next) => patch({ status: next ? "enabled" : "disabled" })}
              label="Enabled"
              hint="A disabled step is skipped without renumbering the rest of the sequence."
            />
          </div>
        ) : null}

        {dirty ? (
          <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-surface-raised px-4 py-3 shadow-xl">
            <p className="text-xs text-amber-200">
              {validationError ?? "You have unsaved changes on this step."}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={discard} disabled={saving} className={ghostButtonClass}>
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

        <div className={cardClass}>
          <h3 className={cardTitleClass}>Actions</h3>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !dirty || Boolean(validationError)}
              className={primaryButtonClass}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setConfirmDelete(true)} className={dangerButtonClass}>
              Delete step
            </button>
          </div>

          <div className="mt-4 rounded-xl border border-border-soft p-3">
            <p className={labelClass}>Send test</p>
            {testRecipients.length === 0 ? (
              <div className="mt-2">
                <EmptyState
                  title="No test recipients yet"
                  hint="Add test addresses under Settings → Test recipients first — test sends bypass the opt-out list, so only trusted addresses belong there."
                />
              </div>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                <div className="inline-flex w-fit rounded-lg border border-border p-0.5">
                  <button
                    type="button"
                    onClick={() => setTestMode("recipient")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      testMode === "recipient" ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Saved
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestMode("custom")}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      testMode === "custom" ? "bg-primary text-black" : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Custom
                  </button>
                </div>
                {testMode === "recipient" ? (
                  <Select value={testRecipientId} onChange={(e) => setTestRecipientId(e.target.value)}>
                    {testRecipients.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label} — {draft.channel === "email" ? r.email ?? "no email" : r.phone ?? "no phone"}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <TextInput
                    value={testCustom}
                    onChange={(e) => setTestCustom(e.target.value)}
                    placeholder={draft.channel === "email" ? "someone@example.com" : "+1 917 555 1234"}
                  />
                )}
                <button
                  type="button"
                  onClick={() => void sendTest()}
                  disabled={testSending}
                  className={`${ghostButtonClass} w-fit`}
                >
                  {testSending ? "Sending…" : `Send test ${draft.channel === "email" ? "email" : "text"}`}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4 lg:col-span-2 lg:self-start">
        <EmailPreview campaignId={campaign.id} stepId={draft.id} step={draft} onError={onError} />
      </div>

      <ConfirmModal
        open={confirmDelete}
        title="Delete this step?"
        confirmLabel="Delete step"
        danger
        busy={deleting}
        onConfirm={() => void doDelete()}
        onCancel={() => setConfirmDelete(false)}
      >
        <p>This removes the step from the sequence. Contacts already past it are unaffected.</p>
      </ConfirmModal>
    </div>
  );
}
