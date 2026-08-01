"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

import type { Campaign } from "../types";
import { Field, Select, TextInput, primaryButtonClass } from "../ui";
import type { CreatorOption } from "./creatorOptions";
import { slugify } from "./validators";

/**
 * Step 1 — the organizing question (spec §2.3 step 1, §1.2). Everything after
 * this step is scoped by the answer: audience eligibility, from-name/brand,
 * and whether a `derived` promo code can even be minted (marketing_promo.py
 * needs a real coach_id to attach a discount to).
 */
export function ForStep(props: {
  options: CreatorOption[];
  value: CreatorOption | null;
  onChange: (option: CreatorOption) => void;
  campaigns: Campaign[];
  onDuplicate: (sourceId: string, name: string, key: string) => void;
  duplicating: boolean;
}): React.JSX.Element {
  const { options, value, onChange, campaigns, onDuplicate, duplicating } = props;
  const [showDuplicate, setShowDuplicate] = useState(false);
  const [sourceId, setSourceId] = useState("");
  const [name, setName] = useState("");
  const [key, setKey] = useState("");

  const creatorLabel = (coachId: string | null | undefined) =>
    options.find((o) => (o.id ?? null) === (coachId ?? null))?.label ?? "Platform-wide";

  const duplicable = campaigns.filter((c) => c.status !== "archived");

  const onPickSource = (id: string) => {
    setSourceId(id);
    const source = campaigns.find((c) => c.id === id);
    if (source) {
      setName(`${source.name} (copy)`);
      setKey(slugify(`${source.key}-copy`));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h3 className="font-display text-lg font-bold text-text-primary">Who is this campaign for?</h3>
        <p className="mt-1 text-sm text-text-secondary">
          Picking a creator scopes the next steps to their audience and their sending identity, and
          is required for a real, redeemable discount code. Picking FitFo builds a platform-wide
          send — most segment-based sends (all users, paid subscribers, power users, …) live there
          too.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {options.map((option) => {
          const active = value?.label === option.label;
          return (
            <button
              key={option.label}
              type="button"
              onClick={() => onChange(option)}
              className={`rounded-xl border px-3 py-4 text-left transition-colors ${
                active
                  ? "border-primary bg-primary-soft text-primary-soft-text"
                  : "border-border-soft bg-surface-muted/30 text-text-secondary hover:border-border hover:text-text-primary"
              }`}
            >
              <span className="block text-sm font-semibold">{option.label}</span>
              {option.handle ? <span className="mt-0.5 block text-[11px] text-text-muted">@{option.handle}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-dashed border-border-soft p-3">
        <button
          type="button"
          onClick={() => setShowDuplicate((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
        >
          <Copy className="h-3.5 w-3.5" />
          Or duplicate an existing campaign as a starting point
        </button>
        {showDuplicate ? (
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-[11px] leading-snug text-text-muted">
              Copies that campaign&apos;s steps and settings (including its creator) as a new draft
              — the same one-per-creator arcs seeded from Home are built this way. This skips the
              rest of the wizard entirely; you land straight on the copy to customize it.
            </p>
            <Field label="Source campaign">
              <Select value={sourceId} onChange={(e) => onPickSource(e.target.value)}>
                <option value="">Choose a campaign to copy…</option>
                {duplicable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {creatorLabel(c.coach_id)}
                  </option>
                ))}
              </Select>
            </Field>
            {sourceId ? (
              <>
                <Field label="New campaign name">
                  <TextInput value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="Key" hint="Must be unique — lowercase letters, numbers, dots, dashes.">
                  <TextInput value={key} onChange={(e) => setKey(slugify(e.target.value))} />
                </Field>
                <div>
                  <button
                    type="button"
                    className={primaryButtonClass}
                    disabled={duplicating || !name.trim() || !key.trim()}
                    onClick={() => onDuplicate(sourceId, name.trim(), key.trim())}
                  >
                    {duplicating ? "Duplicating…" : "Duplicate & open"}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
