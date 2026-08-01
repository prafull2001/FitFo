"use client";

import type { CampaignChannel } from "../types";
import type { CampaignKind } from "./types";

const KIND_OPTIONS: { value: CampaignKind; label: string; hint: string }[] = [
  { value: "send_once", label: "Send once", hint: "One message, out to everyone in the audience a single time." },
  {
    value: "sequence",
    label: "Automated sequence",
    hint: "Several messages over time, spaced days apart, that can enroll new people automatically.",
  },
  {
    value: "event",
    label: "Webinar / event",
    hint: "Reminders timed around one date — before it, at go-live, and after — branching by who attended.",
  },
  {
    value: "evergreen",
    label: "Evergreen rotation",
    hint: "A pool of messages that never ends, picking whichever angle each person has seen least.",
  },
];

const CHANNEL_OPTIONS: { value: CampaignChannel; label: string }[] = [
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "multi", label: "Email + SMS" },
];

export function TypeStep(props: {
  creatorLabel: string;
  kind: CampaignKind | null;
  channel: CampaignChannel;
  onChangeKind: (kind: CampaignKind) => void;
  onChangeChannel: (channel: CampaignChannel) => void;
}): React.JSX.Element {
  const { creatorLabel, kind, channel, onChangeKind, onChangeChannel } = props;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="font-display text-lg font-bold text-text-primary">
          What kind of campaign is this, for {creatorLabel}?
        </h3>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        {KIND_OPTIONS.map((option) => {
          const active = kind === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChangeKind(option.value)}
              className={`rounded-xl border px-3.5 py-3 text-left transition-colors ${
                active
                  ? "border-primary bg-primary-soft text-primary-soft-text"
                  : "border-border-soft bg-surface-muted/30 text-text-secondary hover:border-border hover:text-text-primary"
              }`}
            >
              <span className="block text-sm font-semibold">{option.label}</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-text-muted">{option.hint}</span>
            </button>
          );
        })}
      </div>

      <div>
        <span className="mb-2 block text-xs font-medium text-text-secondary">Channel</span>
        <div className="flex flex-wrap gap-2">
          {CHANNEL_OPTIONS.map((option) => {
            const active = channel === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onChangeChannel(option.value)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium ${
                  active ? "bg-primary text-black" : "border border-border-soft text-text-secondary hover:text-text-primary"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
