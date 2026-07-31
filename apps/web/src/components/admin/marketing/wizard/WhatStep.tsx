"use client";

import { useEffect, useState } from "react";

import { marketingApi } from "../api";
import { BlockEditor } from "../BlockEditor";
import type { CampaignChannel, DiscountScope, MergeTag, MessageStats } from "../types";
import { Field, InfoNote, Select, TextArea, TextInput, labelClass, useDebounced } from "../ui";
import type { WhatState } from "./types";
import { discountPercentError, errorMessage, slugify, trialDaysError } from "./validators";

const DISCOUNT_SCOPES: { value: DiscountScope; label: string }[] = [
  { value: "first_month", label: "First month" },
  { value: "forever", label: "Forever" },
  { value: "one_time", label: "One-time" },
];

export function WhatStep(props: {
  channel: CampaignChannel;
  creatorLabel: string;
  what: WhatState;
  onChange: (next: WhatState) => void;
  mergeTags: MergeTag[];
  onError: (message: string) => void;
}): React.JSX.Element {
  const { channel, creatorLabel, what, onChange, mergeTags, onError } = props;
  const showEmail = channel === "email" || channel === "multi";
  const showSms = channel === "sms" || channel === "multi";

  const [smsStats, setSmsStats] = useState<MessageStats | null>(null);
  const debouncedSmsBody = useDebounced(what.smsBody, 400);

  useEffect(() => {
    if (!showSms || !debouncedSmsBody.trim()) {
      setSmsStats(null);
      return;
    }
    let cancelled = false;
    marketingApi
      .estimate({ body: debouncedSmsBody.trim(), message_type: "auto" })
      .then((res) => {
        if (!cancelled) setSmsStats(res.message);
      })
      .catch((err) => {
        if (!cancelled) onError(errorMessage(err, "Could not estimate SMS segments."));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSms, debouncedSmsBody]);

  const setOffer = (patch: Partial<WhatState["offer"]>) => onChange({ ...what, offer: { ...what.offer, ...patch } });

  const discountError = what.offer.mode !== "none" ? discountPercentError("Discount percent", what.offer.discountPercent) : null;
  const trialError = what.offer.mode !== "none" ? trialDaysError("Trial days", what.offer.trialDays) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Campaign name">
          <TextInput
            value={what.name}
            onChange={(e) => {
              const name = e.target.value;
              onChange({ ...what, name, key: what.key ? what.key : slugify(name) });
            }}
            placeholder="August winback"
          />
        </Field>
        <Field label="Key" hint="Auto-generated — must be unique across all campaigns.">
          <TextInput value={what.key} onChange={(e) => onChange({ ...what, key: slugify(e.target.value) })} />
        </Field>
        <Field label="From name" hint={`Pre-filled from ${creatorLabel}'s default sending identity — editable.`}>
          <TextInput value={what.fromName} onChange={(e) => onChange({ ...what, fromName: e.target.value })} />
        </Field>
        <Field label="From email">
          <TextInput value={what.fromEmail} onChange={(e) => onChange({ ...what, fromEmail: e.target.value })} />
        </Field>
      </div>

      {showEmail ? (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Subject">
              <TextInput
                value={what.subject}
                onChange={(e) => onChange({ ...what, subject: e.target.value })}
                placeholder="Your streak is waiting"
              />
            </Field>
            <Field label="Preheader" hint="Optional — the preview line after the subject in most inboxes.">
              <TextInput value={what.preheader} onChange={(e) => onChange({ ...what, preheader: e.target.value })} />
            </Field>
          </div>
          <div>
            <span className={labelClass}>Content</span>
            <p className="mb-2 text-[11px] leading-snug text-text-muted">
              Starting blank — FitFo has no reusable template gallery yet, so this always begins as
              an empty canvas. Leave it empty and a starter block is added automatically from the
              subject line once this message is created.
            </p>
            <BlockEditor blocks={what.blocks} onChange={(blocks) => onChange({ ...what, blocks })} mergeTags={mergeTags} />
          </div>
        </div>
      ) : null}

      {showSms ? (
        <Field label="SMS message">
          <TextArea
            rows={4}
            value={what.smsBody}
            onChange={(e) => onChange({ ...what, smsBody: e.target.value })}
            placeholder="FitFo: … Reply STOP to opt out."
          />
          {smsStats ? (
            <span className="text-[11px] text-text-muted">
              {smsStats.characters} chars · {smsStats.segments} segment{smsStats.segments === 1 ? "" : "s"} · {smsStats.encoding}
            </span>
          ) : null}
        </Field>
      ) : null}

      <div className="rounded-xl border border-border-soft p-3">
        <span className={labelClass}>Offer (optional)</span>
        <div className="mt-2 flex flex-wrap gap-3">
          <label className="flex items-center gap-1.5 text-sm text-text-primary">
            <input type="radio" checked={what.offer.mode === "none"} onChange={() => setOffer({ mode: "none" })} />
            No offer
          </label>
          <label className="flex items-center gap-1.5 text-sm text-text-primary">
            <input
              type="radio"
              checked={what.offer.mode === "derived"}
              onChange={() => setOffer({ mode: "derived" })}
            />
            Auto-generate a real discount code
          </label>
          <label className="flex items-center gap-1.5 text-sm text-text-primary">
            <input type="radio" checked={what.offer.mode === "fixed"} onChange={() => setOffer({ mode: "fixed" })} />
            Use a code I type myself
          </label>
        </div>
        {what.offer.mode !== "none" ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Discount %" hint="0–90.">
              <TextInput
                type="number"
                min={0}
                max={90}
                value={what.offer.discountPercent}
                onChange={(e) => setOffer({ discountPercent: Number(e.target.value) })}
              />
            </Field>
            <Field label="Trial days" hint="0–90.">
              <TextInput
                type="number"
                min={0}
                max={90}
                value={what.offer.trialDays}
                onChange={(e) => setOffer({ trialDays: Number(e.target.value) })}
              />
            </Field>
            <Field label="Applies">
              <Select
                value={what.offer.discountScope}
                onChange={(e) => setOffer({ discountScope: e.target.value as DiscountScope })}
              >
                {DISCOUNT_SCOPES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
            {what.offer.mode === "fixed" ? (
              <Field label="Code">
                <TextInput
                  value={what.offer.fixedCode}
                  onChange={(e) => setOffer({ fixedCode: e.target.value.toUpperCase() })}
                  placeholder="SAVE20"
                />
              </Field>
            ) : null}
            {discountError ? <p className="text-xs text-red-300 sm:col-span-2">{discountError}</p> : null}
            {trialError ? <p className="text-xs text-red-300 sm:col-span-2">{trialError}</p> : null}
          </div>
        ) : null}
        {what.offer.mode === "derived" ? (
          <div className="mt-2">
            <InfoNote>
              A real, redeemable code is minted automatically on activation — reviewed again on the
              final step.
            </InfoNote>
          </div>
        ) : null}
      </div>
    </div>
  );
}
