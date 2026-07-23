"use client";

import type { CoachingTier } from "@/lib/coachingApi";

const TIER_OPTIONS: {
  value: CoachingTier;
  label: string;
  blurb: string;
}[] = [
  {
    value: "high_tier",
    label: "High tier",
    blurb: "Full 1:1 coaching flow",
  },
  {
    value: "low_tier",
    label: "Low tier",
    blurb: "Self-serve community flow",
  },
];

/**
 * Which coaching experience an access code unlocks once redeemed. The choice
 * is resolved server-side to one of the coach's published packages of that
 * tier, and the mobile app branches its flow on it. Defaults to high tier so
 * existing behavior is unchanged.
 */
export function CoachingTierPicker({
  value,
  onChange,
  label = "Flow",
}: {
  value: CoachingTier;
  onChange: (next: CoachingTier) => void;
  label?: string;
}) {
  return (
    <div>
      <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-text-muted">
        {label}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {TIER_OPTIONS.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                selected
                  ? "border-primary bg-primary/10"
                  : "border-border-soft hover:border-border"
              }`}
            >
              <span
                className={`block text-[13.5px] font-semibold ${
                  selected ? "text-primary" : "text-text-primary"
                }`}
              >
                {option.label}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-text-muted">
                {option.blurb}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
