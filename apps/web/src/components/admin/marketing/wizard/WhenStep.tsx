"use client";

import { Field, Select, TextInput, Toggle, WarnNote, labelClass, useHourOptions } from "../ui";
import type { CampaignKind, WhenState } from "./types";
import {
  eventDurationError,
  gapHoursError,
  budgetError,
  delayDaysError,
  maxMessagesError,
} from "./validators";

export function WhenStep(props: {
  kind: CampaignKind;
  when: WhenState;
  onChange: (next: WhenState) => void;
}): React.JSX.Element {
  const { kind, when, onChange } = props;
  const hourOptions = useHourOptions();

  const set = (patch: Partial<WhenState>) => onChange({ ...when, ...patch });

  if (kind === "send_once") {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
            <input type="radio" className="mt-1" checked={when.activateIntent === "now"} onChange={() => set({ activateIntent: "now" })} />
            <span>
              <span className="block text-sm font-medium text-text-primary">Send as soon as I activate this</span>
              <span className="block text-[11px] leading-snug text-text-muted">
                There is no scheduled-for-later send today — activating is what starts it.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
            <input
              type="radio"
              className="mt-1"
              checked={when.activateIntent === "later"}
              onChange={() => set({ activateIntent: "later" })}
            />
            <span className="block text-sm font-medium text-text-primary">Save as draft, I&apos;ll activate it later</span>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Timezone" hint="An IANA name, like America/New_York.">
            <TextInput value={when.timezone} onChange={(e) => set({ timezone: e.target.value })} />
          </Field>
          <Field label="Quiet hours start">
            <Select value={when.quietStartHour} onChange={(e) => set({ quietStartHour: Number(e.target.value) })}>
              {hourOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Quiet hours end">
            <Select value={when.quietEndHour} onChange={(e) => set({ quietEndHour: Number(e.target.value) })}>
              {hourOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
    );
  }

  if (kind === "sequence") {
    const delayError = delayDaysError("Default gap between messages", when.defaultDelayDays);
    return (
      <div className="flex flex-col gap-4">
        <Field label="Default gap between messages (days)" hint="0–365.">
          <TextInput
            type="number"
            min={0}
            max={365}
            value={when.defaultDelayDays}
            onChange={(e) => set({ defaultDelayDays: Number(e.target.value) })}
          />
        </Field>
        {delayError ? <p className="-mt-2 text-xs text-red-300">{delayError}</p> : null}

        <div className="flex flex-col gap-2">
          <span className={labelClass}>Anchor</span>
          <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
            <input type="radio" className="mt-1" checked={when.sendAnchor === "enrollment"} onChange={() => set({ sendAnchor: "enrollment" })} />
            <span className="text-sm font-medium text-text-primary">Each person&apos;s own signup hour</span>
          </label>
          <label className="flex items-start gap-2 rounded-xl border border-border-soft px-3 py-2.5">
            <input type="radio" className="mt-1" checked={when.sendAnchor === "local_time"} onChange={() => set({ sendAnchor: "local_time" })} />
            <span className="text-sm font-medium text-text-primary">One fixed time for everyone</span>
          </label>
        </div>

        <Toggle
          checked={when.autoEnroll}
          onChange={(next) => set({ autoEnroll: next })}
          label="Auto-enroll new people as they join the list above"
          hint="New members of the list picked in the previous step join this sequence automatically."
        />
        <Toggle
          checked={when.stopOnConversion}
          onChange={(next) => set({ stopOnConversion: next })}
          label="Stop the sequence for anyone who becomes a paying customer"
        />
      </div>
    );
  }

  if (kind === "event") {
    const durationError = eventDurationError("Duration", when.eventDurationMinutes);
    return (
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Event date & time" hint="Stored as UTC, shown in your browser's local time.">
            <TextInput type="datetime-local" value={when.eventAt} onChange={(e) => set({ eventAt: e.target.value })} />
          </Field>
          <Field label="Event URL">
            <TextInput value={when.eventUrl} onChange={(e) => set({ eventUrl: e.target.value })} placeholder="https://zoom.us/j/…" />
          </Field>
          <Field label="Duration (minutes)" hint="0–1440.">
            <TextInput
              type="number"
              min={0}
              max={1440}
              value={when.eventDurationMinutes}
              onChange={(e) => set({ eventDurationMinutes: Number(e.target.value) })}
            />
          </Field>
        </div>
        {durationError ? <p className="text-xs text-red-300">{durationError}</p> : null}
        <WarnNote>
          This first message goes out on registration by default (not tied to the event moment) —
          add reminder steps with their own offsets from the campaign&apos;s Content tab after creating this.
        </WarnNote>
      </div>
    );
  }

  // evergreen
  const emailGapError = gapHoursError("Email gap", when.emailGapHours);
  const smsGapError = gapHoursError("SMS gap", when.smsGapHours);
  const budgetErr = budgetError("Daily budget", when.dailyBudgetUsd);
  const maxMessagesErr = maxMessagesError("Max messages per person", when.maxMessagesPerContact);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Minimum gap between emails (hours)" hint="1–1440.">
          <TextInput type="number" min={1} max={1440} value={when.emailGapHours} onChange={(e) => set({ emailGapHours: Number(e.target.value) })} />
        </Field>
        <Field label="Minimum gap between texts (hours)" hint="1–1440.">
          <TextInput type="number" min={1} max={1440} value={when.smsGapHours} onChange={(e) => set({ smsGapHours: Number(e.target.value) })} />
        </Field>
        <Field label="Daily budget (USD)" hint="0 = uncapped, only the global carrier cap still applies.">
          <TextInput type="number" min={0} step="0.01" value={when.dailyBudgetUsd} onChange={(e) => set({ dailyBudgetUsd: Number(e.target.value) })} />
        </Field>
        <Field label="Max messages per person ever" hint="0 = uncapped.">
          <TextInput
            type="number"
            min={0}
            max={10_000}
            value={when.maxMessagesPerContact}
            onChange={(e) => set({ maxMessagesPerContact: Number(e.target.value) })}
          />
        </Field>
      </div>
      {[emailGapError, smsGapError, budgetErr, maxMessagesErr].filter(Boolean).map((msg, i) => (
        <p key={i} className="-mt-2 text-xs text-red-300">
          {msg}
        </p>
      ))}
    </div>
  );
}
