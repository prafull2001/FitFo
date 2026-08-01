"use client";

/**
 * The guided create-campaign flow (campaigns-ux-spec §2.3).
 *
 * A 6-step wizard — For, Type, Who, What, When, Review — that only ever
 * offers what the engine can actually do today. Nothing reaches the backend
 * before "Review": Cancel at any earlier step leaves nothing to clean up.
 * "Create as draft" and "Create and activate now" both create the same rows
 * (`createCampaign` → `createStep` → list attach/import); "activate now" only
 * adds one more call (`setCampaignStatus`) behind the same typed-confirmation
 * modal used everywhere else real sending starts.
 *
 * Two deliberate forks from the spec's literal wireframe, forced by the given
 * component contract (a controlled `open`/`onClose` modal, not a routed page
 * with its own `?creator=` navigation target):
 *   1. The "switch to a platform-wide segment" escape hatch (step 3) has
 *      nowhere to navigate *to* from inside this component, so it closes the
 *      wizard with an explicit notice pointing at the classic Broadcast
 *      composer instead of silently doing nothing.
 *   2. "Jacob & Nuno" is a UI-only pairing (spec §2.0) but `Campaign.coach_id`
 *      is a single FK — picking the combined option resolves to whichever
 *      member the rest of the codebase already treats as that community's
 *      owner (see wizard/creatorOptions.ts), not a fresh disambiguation step.
 */

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";

import { marketingApi } from "./api";
import type { Campaign, CampaignChannel, LeadList, MergeTag, Overview } from "./types";
import { ConfirmModal, cardTitleClass, ghostButtonClass, primaryButtonClass } from "./ui";
import { PLATFORM_WIDE_OPTION, buildCreatorOptions, findCreatorOption } from "./wizard/creatorOptions";
import { ForStep } from "./wizard/ForStep";
import { ReviewStep, type ReadinessPreview } from "./wizard/ReviewStep";
import {
  initialWizardState,
  WIZARD_STEP_KEYS,
  WIZARD_STEP_LABELS,
  type CampaignKind,
  type WizardState,
  type WizardStepKey,
} from "./wizard/types";
import {
  budgetError,
  delayDaysError,
  discountPercentError,
  errorMessage,
  eventDurationError,
  gapHoursError,
  hourError,
  isEmailLike,
  maxMessagesError,
  trialDaysError,
} from "./wizard/validators";
import { TypeStep } from "./wizard/TypeStep";
import { WhatStep } from "./wizard/WhatStep";
import { WhenStep } from "./wizard/WhenStep";
import { WhoStep } from "./wizard/WhoStep";

type LeadSourceOption = { key: string; label: string; coach_scoped: boolean };

const CHANNEL_LABEL: Record<CampaignChannel, string> = { email: "Email", sms: "SMS", multi: "Email + SMS" };
const KIND_LABEL: Record<CampaignKind, string> = {
  send_once: "Send once",
  sequence: "Automated sequence",
  event: "Webinar / event",
  evergreen: "Evergreen rotation",
};

function formatHour(hour: number): string {
  return `${((hour + 11) % 12) + 1}${hour < 12 ? "am" : "pm"}`;
}

function scheduleModeFor(kind: CampaignKind): "sequence" | "event" | "evergreen" {
  if (kind === "event") return "event";
  if (kind === "evergreen") return "evergreen";
  return "sequence";
}

function buildCampaignPayload(state: WizardState): Record<string, unknown> {
  const kind = state.kind ?? "send_once";
  const payload: Record<string, unknown> = {
    name: state.what.name.trim(),
    key: state.what.key.trim() || undefined,
    coach_id: state.creator?.id ?? null,
    channel: state.channel,
    schedule_mode: scheduleModeFor(kind),
    from_name: state.what.fromName.trim() || undefined,
    from_email: state.what.fromEmail.trim() || undefined,
    reply_to: state.what.replyTo.trim() || undefined,
  };

  if (kind === "send_once") {
    payload.timezone = state.when.timezone.trim();
    payload.quiet_start_hour = state.when.quietStartHour;
    payload.quiet_end_hour = state.when.quietEndHour;
    // A one-off send should never silently pick up new arrivals later.
    payload.auto_enroll = false;
  } else if (kind === "sequence") {
    payload.default_delay_days = state.when.defaultDelayDays;
    payload.send_anchor = state.when.sendAnchor;
    payload.auto_enroll = state.when.autoEnroll;
    payload.stop_on_conversion = state.when.stopOnConversion;
  } else if (kind === "event") {
    payload.event_at = state.when.eventAt ? new Date(state.when.eventAt).toISOString() : null;
    payload.event_url = state.when.eventUrl.trim() || undefined;
    payload.event_duration_minutes = state.when.eventDurationMinutes;
  } else {
    payload.email_gap_hours = state.when.emailGapHours;
    payload.sms_gap_hours = state.when.smsGapHours;
    payload.daily_budget_usd = state.when.dailyBudgetUsd;
    payload.max_messages_per_contact = state.when.maxMessagesPerContact;
  }

  return payload;
}

/**
 * One step in, one channel per row: `Step.channel` is `"email" | "sms"`, never
 * "multi" — a multi-channel campaign holds separate email and sms step rows.
 * For "Email + SMS" this wizard's single "first message" becomes two rows
 * (delay 0 on both, so they land together), rather than dropping whichever
 * content the Step type can't represent on one row.
 */
function buildStepPayloads(state: WizardState): Record<string, unknown>[] {
  const showEmail = state.channel === "email" || state.channel === "multi";
  const showSms = state.channel === "sms" || state.channel === "multi";
  const isMulti = state.channel === "multi";

  const offerPatch: Record<string, unknown> =
    state.what.offer.mode === "none"
      ? {}
      : {
          promo_mode: state.what.offer.mode,
          discount_percent: state.what.offer.discountPercent,
          trial_days: state.what.offer.trialDays,
          discount_scope: state.what.offer.discountScope,
          ...(state.what.offer.mode === "fixed" ? { promo_code_fixed: state.what.offer.fixedCode.trim() } : {}),
        };

  const steps: Record<string, unknown>[] = [];
  if (showEmail) {
    steps.push({
      channel: "email",
      subject: state.what.subject.trim(),
      preheader: state.what.preheader.trim() || undefined,
      blocks: state.what.blocks,
      ...offerPatch,
      ...(isMulti ? { delay_days: 0 } : {}),
    });
  }
  if (showSms) {
    steps.push({
      channel: "sms",
      sms_body: state.what.smsBody.trim(),
      // The offer lives on the email half of a multi-channel first message —
      // duplicating it onto the sms row too would just re-derive the same
      // HMAC code a second time for no benefit.
      ...(isMulti ? { delay_days: 0 } : offerPatch),
    });
  }
  return steps;
}

function computeReadinessPreview(state: WizardState, overview: Overview | null, showEmail: boolean, showSms: boolean): ReadinessPreview {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (showEmail && !state.what.subject.trim()) blockers.push("No subject line set for the email message.");
  if (showSms && !state.what.smsBody.trim()) blockers.push("No SMS body set for the text message.");

  if (state.who.mode === "existing_list" && !state.who.existingListId) {
    blockers.push("No lead list is attached to this campaign.");
  }
  if (state.who.mode === "new_list" && !state.who.newList.autoSources.length && !state.who.newList.pasteText.trim()) {
    warnings.push("The new list has no auto-source and nothing pasted yet — it will start empty.");
  }

  if (overview) {
    if (showEmail && !overview.channels.email.configured) blockers.push("Email is not configured (set RESEND_API_KEY).");
    if (showSms && !overview.channels.sms.configured) {
      blockers.push("SMS is not configured (set TELNYX_API_KEY and TELNYX_FROM_NUMBER).");
    }
    if (!overview.settings.engine_enabled) {
      warnings.push(
        "The marketing engine master switch is off — this campaign will be active but nothing will send until you turn it on.",
      );
    }
    if (showSms && !overview.settings.sms_carrier_verified) {
      warnings.push(
        `Carrier verification is pending, so SMS is capped at ${overview.settings.sms_daily_segment_cap} segments a day.`,
      );
    }
  }

  if (state.kind === "evergreen") {
    if (!state.when.dailyBudgetUsd && showSms) {
      warnings.push(
        "This campaign texts and has no daily budget. An evergreen campaign never finishes on its own, so without a budget it has no ceiling on spend either — only the global carrier cap.",
      );
    }
    if (!state.when.maxMessagesPerContact) {
      warnings.push("No per-contact message ceiling is set, so a contact who never converts will keep receiving messages indefinitely.");
    }
  }

  return { ready: blockers.length === 0, blockers, warnings };
}

function buildSummaryRows(
  state: WizardState,
  lists: LeadList[],
  showEmail: boolean,
  showSms: boolean,
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [
    { label: "Name", value: state.what.name || "—" },
    { label: "For", value: state.creator?.label ?? "—" },
    { label: "Channel", value: CHANNEL_LABEL[state.channel] },
    { label: "Type", value: state.kind ? KIND_LABEL[state.kind] : "—" },
  ];

  if (state.who.mode === "existing_list") {
    const list = lists.find((l) => l.id === state.who.existingListId);
    rows.push({
      label: "Audience",
      value: list ? `${(list.member_count ?? 0).toLocaleString()} people in "${list.name}"` : "—",
    });
  } else {
    const sourceCount = state.who.newList.autoSources.length;
    const pasted = state.who.newList.pasteText.trim().length > 0;
    rows.push({
      label: "Audience",
      value: `New list "${state.who.newList.name || "untitled"}"${sourceCount ? ` · ${sourceCount} auto-source(s)` : ""}${
        pasted ? " · pasted contacts" : ""
      }`,
    });
  }

  if (showEmail) rows.push({ label: "Subject", value: state.what.subject || "—" });
  if (showSms) {
    const body = state.what.smsBody.trim();
    rows.push({ label: "SMS", value: body ? `${body.slice(0, 60)}${body.length > 60 ? "…" : ""}` : "—" });
  }

  const kind = state.kind ?? "send_once";
  if (kind === "send_once") {
    rows.push({
      label: "Sends",
      value: `${state.when.activateIntent === "now" ? "As soon as activated" : "Draft — activate later"} · ${state.when.timezone} · quiet ${formatHour(
        state.when.quietStartHour,
      )}–${formatHour(state.when.quietEndHour)}`,
    });
  } else if (kind === "sequence") {
    rows.push({
      label: "Cadence",
      value: `${state.when.defaultDelayDays}d apart · ${
        state.when.sendAnchor === "enrollment" ? "recipient's signup hour" : "fixed time"
      }${state.when.autoEnroll ? " · auto-enrolls" : ""}`,
    });
  } else if (kind === "event") {
    rows.push({
      label: "Event",
      value: state.when.eventAt ? `${new Date(state.when.eventAt).toLocaleString()} · ${state.when.eventDurationMinutes}min` : "—",
    });
  } else {
    rows.push({ label: "Rotation", value: `min ${state.when.emailGapHours}h email / ${state.when.smsGapHours}h sms gap` });
  }

  return rows;
}

export function CreateCampaignWizard(props: {
  open: boolean;
  coaches: { id: string; name: string; handle?: string | null }[];
  /** Preselect a creator — the row the operator clicked 'New campaign' on. */
  initialCoachId?: string | null;
  onClose: () => void;
  onCreated: (campaign: Campaign) => void;
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}): React.JSX.Element {
  const { open, coaches, onClose, onCreated, onError, onNotice } = props;

  const creatorOptions = useMemo(() => buildCreatorOptions(coaches), [coaches]);

  const [step, setStep] = useState<WizardStepKey>("for");
  const [state, setState] = useState<WizardState>(() => initialWizardState({}));

  // Reopening the wizard from a different creator's row must land on that
  // creator, not on whoever was chosen last time. `creator` is a CreatorOption
  // (it carries every coach id whose leads the audience step may draw on), so
  // the incoming coach_id has to be resolved against the built options rather
  // than assigned raw.
  useEffect(() => {
    if (!props.open) return;
    setStep("for");
    if (!props.initialCoachId) return;
    const preset = findCreatorOption(buildCreatorOptions(props.coaches), props.initialCoachId);
    if (preset) {
      setState((current) => (current.creator?.id === preset.id ? current : { ...current, creator: preset }));
    }
  }, [props.open, props.initialCoachId, props.coaches]);

  const [loadingData, setLoadingData] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [lists, setLists] = useState<LeadList[]>([]);
  const [leadSources, setLeadSources] = useState<LeadSourceOption[]>([]);
  const [mergeTags, setMergeTags] = useState<MergeTag[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [pendingActivate, setPendingActivate] = useState<Campaign | null>(null);

  // (Re)load everything the wizard needs each time it opens, and start over
  // from step 1 — a stale campaign/list snapshot from a prior open would be
  // actively misleading for "who already has a list for this creator".
  useEffect(() => {
    if (!open) return;
    setStep("for");
    setLoadingData(true);
    setOverview(null);
    Promise.all([
      marketingApi.campaigns(true),
      marketingApi.lists(),
      marketingApi.options(),
      marketingApi.blocksMeta(),
      marketingApi.settings(),
    ])
      .then(([campaignsRes, listsRes, optionsRes, blocksRes, settingsRes]) => {
        setCampaigns(campaignsRes.campaigns);
        setLists(listsRes.lists);
        setLeadSources(optionsRes.lead_sources);
        setMergeTags(blocksRes.merge_tags);
        setState(
          initialWizardState({
            fromName: settingsRes.settings.default_from_name,
            fromEmail: settingsRes.settings.default_from_email,
            replyTo: settingsRes.settings.default_reply_to,
          }),
        );
      })
      .catch((err) => onError(errorMessage(err, "Could not load campaign setup data.")))
      .finally(() => setLoadingData(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Fetched lazily, once, only when the operator actually reaches Review —
  // no reason to pay for it if they cancel earlier.
  useEffect(() => {
    if (step !== "review" || overview) return;
    marketingApi.overview().then(setOverview).catch((err) => onError(errorMessage(err, "Could not load engine status.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // A coach-scoped auto-source checked while a specific creator was picked
  // becomes meaningless (and was disabled in the UI) the moment the operator
  // switches back to FitFo platform-wide — drop it rather than let a
  // disabled-but-still-checked box silently ship.
  useEffect(() => {
    if (!state.creator || state.creator.id !== null) return;
    const coachScopedKeys = new Set(leadSources.filter((s) => s.coach_scoped).map((s) => s.key));
    setState((s) => {
      if (!s.who.newList.autoSources.some((k) => coachScopedKeys.has(k))) return s;
      return {
        ...s,
        who: { ...s.who, newList: { ...s.who.newList, autoSources: s.who.newList.autoSources.filter((k) => !coachScopedKeys.has(k)) } },
      };
    });
  }, [state.creator, leadSources]);

  const campaignsById = useMemo(() => new Map(campaigns.map((c) => [c.id, c] as const)), [campaigns]);

  const showEmail = state.channel === "email" || state.channel === "multi";
  const showSms = state.channel === "sms" || state.channel === "multi";

  const stepIndex = WIZARD_STEP_KEYS.indexOf(step);

  const stepError = useMemo((): string | null => {
    switch (step) {
      case "for":
        return state.creator ? null : "Pick who this campaign is for.";
      case "type":
        return state.kind ? null : "Pick a campaign type.";
      case "who":
        if (state.who.mode === "existing_list") return state.who.existingListId ? null : "Pick a list.";
        if (!state.who.newList.name.trim()) return "Name this list.";
        if (!state.who.newList.key.trim()) return "Give this list a key.";
        return null;
      case "what": {
        if (!state.what.name.trim()) return "Name this campaign.";
        if (!state.what.key.trim()) return "This campaign needs a key.";
        if (state.what.fromEmail.trim() && !isEmailLike(state.what.fromEmail)) return "From email must be a valid address.";
        if (state.what.replyTo.trim() && !isEmailLike(state.what.replyTo)) return "Reply-to must be a valid address.";
        if (showEmail && !state.what.subject.trim()) return "Write a subject line.";
        if (showSms && !state.what.smsBody.trim()) return "Write the SMS message.";
        if (state.what.offer.mode !== "none") {
          const discountErr = discountPercentError("Discount percent", state.what.offer.discountPercent);
          if (discountErr) return discountErr;
          const trialErr = trialDaysError("Trial days", state.what.offer.trialDays);
          if (trialErr) return trialErr;
          if (state.what.offer.mode === "fixed" && !state.what.offer.fixedCode.trim()) return "Enter the fixed code.";
        }
        return null;
      }
      case "when": {
        const kind = state.kind ?? "send_once";
        if (kind === "send_once") {
          if (!state.when.timezone.trim()) return "Timezone is required.";
          return hourError("Quiet start hour", state.when.quietStartHour) ?? hourError("Quiet end hour", state.when.quietEndHour);
        }
        if (kind === "sequence") return delayDaysError("Default gap between messages", state.when.defaultDelayDays);
        if (kind === "event") {
          if (!state.when.eventAt.trim()) return "Pick an event date & time.";
          return eventDurationError("Duration", state.when.eventDurationMinutes);
        }
        return (
          gapHoursError("Email gap", state.when.emailGapHours) ??
          gapHoursError("SMS gap", state.when.smsGapHours) ??
          budgetError("Daily budget", state.when.dailyBudgetUsd) ??
          maxMessagesError("Max messages per person", state.when.maxMessagesPerContact)
        );
      }
      default:
        return null;
    }
  }, [step, state, showEmail, showSms]);

  const handleBack = () => {
    if (stepIndex > 0) setStep(WIZARD_STEP_KEYS[stepIndex - 1]);
  };
  const handleNext = () => {
    if (stepError || stepIndex >= WIZARD_STEP_KEYS.length - 1) return;
    setStep(WIZARD_STEP_KEYS[stepIndex + 1]);
  };

  const openLegacyEscape = () => {
    onNotice(
      "Platform-wide product segments (all users, paid, power users, dormant 30+ days, …) use the classic Broadcast composer, not this wizard — closing so you can open it from the Campaigns page.",
    );
    onClose();
  };

  const handleDuplicate = async (sourceId: string, name: string, key: string) => {
    setDuplicating(true);
    try {
      const { campaign } = await marketingApi.duplicateCampaign(sourceId, { name, key });
      onNotice(`Duplicated as "${campaign.name}" — a new draft, ready to customize.`);
      onCreated(campaign);
      onClose();
    } catch (err) {
      onError(errorMessage(err, "Could not duplicate that campaign."));
    } finally {
      setDuplicating(false);
    }
  };

  /** createCampaign → createStep(s) → list attach/import. Never touches status. */
  const performCreate = async (): Promise<Campaign | null> => {
    let campaign: Campaign;
    try {
      const res = await marketingApi.createCampaign(buildCampaignPayload(state));
      campaign = res.campaign;
    } catch (err) {
      onError(errorMessage(err, "Could not create the campaign."));
      return null;
    }

    try {
      for (const stepPayload of buildStepPayloads(state)) {
        await marketingApi.createStep(campaign.id, stepPayload);
      }
    } catch (err) {
      onError(
        `"${campaign.name}" was created, but adding its first message failed: ${errorMessage(err, "unknown error")}. ` +
          "Open it from the campaign list to finish setting it up.",
      );
      onCreated(campaign);
      return null;
    }

    try {
      if (state.who.mode === "existing_list" && state.who.existingListId) {
        await marketingApi.updateList(state.who.existingListId, { campaign_id: campaign.id });
      } else if (state.who.mode === "new_list") {
        const { list } = await marketingApi.createList({
          key: state.who.newList.key,
          name: state.who.newList.name,
          campaign_id: campaign.id,
          auto_sources: state.who.newList.autoSources,
        });
        if (state.who.newList.pasteText.trim()) {
          await marketingApi.importContacts(list.id, { text: state.who.newList.pasteText, source: "wizard_paste" });
        }
      }
    } catch (err) {
      onError(
        `"${campaign.name}" was created, but attaching its audience failed: ${errorMessage(err, "unknown error")}. ` +
          "Open it from the campaign list to attach a list.",
      );
      onCreated(campaign);
      return null;
    }

    return campaign;
  };

  const createDraft = async () => {
    setSubmitting(true);
    try {
      const campaign = await performCreate();
      if (campaign) {
        onNotice(`"${campaign.name}" created as a draft.`);
        onCreated(campaign);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const createAndActivate = async () => {
    setSubmitting(true);
    try {
      const campaign = await performCreate();
      if (campaign) setPendingActivate(campaign);
    } finally {
      setSubmitting(false);
    }
  };

  const confirmActivate = async () => {
    if (!pendingActivate) return;
    setSubmitting(true);
    try {
      const { campaign: activated } = await marketingApi.setCampaignStatus(pendingActivate.id, "active");
      onNotice(`"${activated.name}" created and activated.`);
      onCreated(activated);
      setPendingActivate(null);
      onClose();
    } catch (err) {
      onError(
        `"${pendingActivate.name}" was created as a draft, but activation failed: ${errorMessage(err, "unknown error")}`,
      );
      onCreated(pendingActivate);
      setPendingActivate(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const cancelActivate = () => {
    if (pendingActivate) {
      onNotice(`"${pendingActivate.name}" created as a draft — activate it from the campaign page when ready.`);
      onCreated(pendingActivate);
    }
    setPendingActivate(null);
    onClose();
  };

  if (!open) return <></>;

  const readinessPreview = computeReadinessPreview(state, overview, showEmail, showSms);
  const summaryRows = buildSummaryRows(state, lists, showEmail, showSms);

  let stepContent: React.JSX.Element;
  if (loadingData) {
    stepContent = <p className="py-10 text-center text-sm text-text-muted">Loading…</p>;
  } else {
    switch (step) {
      case "for":
        stepContent = (
          <ForStep
            options={creatorOptions}
            value={state.creator}
            onChange={(creator) => setState((s) => ({ ...s, creator, who: { ...s.who, existingListId: null } }))}
            campaigns={campaigns}
            onDuplicate={handleDuplicate}
            duplicating={duplicating}
          />
        );
        break;
      case "type":
        stepContent = (
          <TypeStep
            creatorLabel={state.creator?.label ?? "—"}
            kind={state.kind}
            channel={state.channel}
            onChangeKind={(kind) => setState((s) => ({ ...s, kind }))}
            onChangeChannel={(channel) => setState((s) => ({ ...s, channel }))}
          />
        );
        break;
      case "who":
        stepContent = (
          <WhoStep
            creator={state.creator ?? PLATFORM_WIDE_OPTION}
            lists={lists}
            campaignsById={campaignsById}
            leadSources={leadSources}
            loadingLists={loadingData}
            who={state.who}
            onChange={(who) => setState((s) => ({ ...s, who }))}
            onOpenLegacyEscape={openLegacyEscape}
            onError={onError}
          />
        );
        break;
      case "what":
        stepContent = (
          <WhatStep
            channel={state.channel}
            creatorLabel={state.creator?.label ?? "FitFo"}
            what={state.what}
            onChange={(what) => setState((s) => ({ ...s, what }))}
            mergeTags={mergeTags}
            onError={onError}
          />
        );
        break;
      case "when":
        stepContent = (
          <WhenStep kind={state.kind ?? "send_once"} when={state.when} onChange={(when) => setState((s) => ({ ...s, when }))} />
        );
        break;
      case "review":
      default:
        stepContent = (
          <ReviewStep
            summary={summaryRows}
            coachId={state.creator?.id ?? null}
            kind={state.kind ?? "send_once"}
            promoMode={state.what.offer.mode}
            readinessPreview={readinessPreview}
            onCreateDraft={() => void createDraft()}
            onCreateAndActivate={() => void createAndActivate()}
            busy={submitting}
          />
        );
        break;
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-8">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-border-soft px-5 py-4">
          <div>
            <h2 className={cardTitleClass}>New campaign</h2>
            <p className="text-xs text-text-muted">Creating always makes a draft first — nothing sends until you activate it.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={ghostButtonClass}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-border-soft px-5 py-3">
          {WIZARD_STEP_KEYS.map((key, i) => {
            const active = key === step;
            const clickable = i <= stepIndex;
            return (
              <button
                key={key}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && setStep(key)}
                className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed ${
                  active ? "bg-primary text-black" : clickable ? "text-text-secondary hover:text-text-primary" : "text-text-muted"
                }`}
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                    active ? "bg-black/20" : "bg-surface-muted"
                  }`}
                >
                  {i + 1}
                </span>
                {WIZARD_STEP_LABELS[key]}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">{stepContent}</div>

        {step !== "review" ? (
          <div className="flex items-center justify-between gap-3 border-t border-border-soft px-5 py-4">
            <button type="button" onClick={handleBack} disabled={stepIndex === 0} className={ghostButtonClass}>
              Back
            </button>
            <div className="flex items-center gap-3">
              {stepError ? <p className="text-xs text-amber-300">{stepError}</p> : null}
              <button type="button" onClick={handleNext} disabled={Boolean(stepError)} className={primaryButtonClass}>
                Continue
              </button>
            </div>
          </div>
        ) : (
          <div className="border-t border-border-soft px-5 py-4">
            <button type="button" onClick={handleBack} className={ghostButtonClass}>
              Back
            </button>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(pendingActivate)}
        title={`Activate "${pendingActivate?.name ?? ""}"?`}
        confirmLabel="Activate"
        requirePhrase={pendingActivate?.name}
        busy={submitting}
        onConfirm={() => void confirmActivate()}
        onCancel={cancelActivate}
      >
        <p>This starts sending real messages. It is the button that starts spending money.</p>
        <p>
          Once active, FitFo checks for anyone due every 10 minutes automatically — you don&apos;t need to click Send
          again.
        </p>
      </ConfirmModal>
    </div>
  );
}
