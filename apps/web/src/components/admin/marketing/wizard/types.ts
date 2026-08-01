import type { Block, CampaignChannel, DiscountScope, PromoMode } from "../types";
import type { CreatorOption } from "./creatorOptions";

export const WIZARD_STEP_KEYS = ["for", "type", "who", "what", "when", "review"] as const;
export type WizardStepKey = (typeof WIZARD_STEP_KEYS)[number];

export const WIZARD_STEP_LABELS: Record<WizardStepKey, string> = {
  for: "For",
  type: "Type",
  who: "Who",
  what: "What",
  when: "When",
  review: "Review",
};

/**
 * UI-level "type" choice. Both `send_once` and `sequence` map onto the same
 * backend `schedule_mode: "sequence"` — the distinction is purely how many
 * messages the operator intends to build (spec §2.3 step 2: "sequence, 1 step"
 * vs "sequence, N steps") and is never sent to the backend by itself.
 */
export type CampaignKind = "send_once" | "sequence" | "event" | "evergreen";

export type WhoMode = "existing_list" | "new_list";

export type OfferDraft = {
  mode: PromoMode;
  discountPercent: number;
  trialDays: number;
  discountScope: DiscountScope;
  fixedCode: string;
};

export type NewListDraft = {
  name: string;
  key: string;
  autoSources: string[];
  pasteText: string;
};

export type WhoState = {
  mode: WhoMode;
  existingListId: string | null;
  newList: NewListDraft;
};

export type WhatState = {
  name: string;
  key: string;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  subject: string;
  preheader: string;
  blocks: Block[];
  smsBody: string;
  offer: OfferDraft;
};

export type WhenState = {
  activateIntent: "now" | "later";
  timezone: string;
  quietStartHour: number;
  quietEndHour: number;
  defaultDelayDays: number;
  sendAnchor: "enrollment" | "local_time";
  autoEnroll: boolean;
  stopOnConversion: boolean;
  eventAt: string;
  eventUrl: string;
  eventDurationMinutes: number;
  emailGapHours: number;
  smsGapHours: number;
  dailyBudgetUsd: number;
  maxMessagesPerContact: number;
};

export type WizardState = {
  creator: CreatorOption | null;
  kind: CampaignKind | null;
  channel: CampaignChannel;
  who: WhoState;
  what: WhatState;
  when: WhenState;
};

export function initialWizardState(defaults: {
  fromName?: string | null;
  fromEmail?: string | null;
  replyTo?: string | null;
}): WizardState {
  return {
    creator: null,
    kind: null,
    channel: "email",
    who: {
      mode: "existing_list",
      existingListId: null,
      newList: { name: "", key: "", autoSources: [], pasteText: "" },
    },
    what: {
      name: "",
      key: "",
      fromName: defaults.fromName ?? "",
      fromEmail: defaults.fromEmail ?? "",
      replyTo: defaults.replyTo ?? "",
      subject: "",
      preheader: "",
      blocks: [],
      smsBody: "",
      offer: { mode: "none", discountPercent: 20, trialDays: 0, discountScope: "first_month", fixedCode: "" },
    },
    when: {
      activateIntent: "now",
      timezone: "America/New_York",
      quietStartHour: 8,
      quietEndHour: 21,
      defaultDelayDays: 2,
      sendAnchor: "enrollment",
      autoEnroll: false,
      stopOnConversion: false,
      eventAt: "",
      eventUrl: "",
      eventDurationMinutes: 60,
      emailGapHours: 72,
      smsGapHours: 48,
      dailyBudgetUsd: 0,
      maxMessagesPerContact: 0,
    },
  };
}
