"use client";

/**
 * The persistent creator switcher used by Home and the Campaign list.
 *
 * ~95% of sends are for one specific creator, not "the app" as a whole — see
 * the campaigns UX spec, §1.2. That fact is why this renders like a
 * workspace switcher (one control that sets the mental model for the whole
 * screen) rather than a filter dropdown buried in a toolbar, and why "All
 * creators" is modeled as an explicit view rather than the default a fresh
 * page load lands on — it is the absence of a selection, not a selection.
 *
 * `Campaign.coach_id` is the only backend concept involved here; everything
 * below (grouping, labels, the platform-wide bucket) is UI-only.
 */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export type RawCoach = { id: string; name: string; handle?: string | null };

export type CreatorOption = {
  /** Stable selection key: a coach id, a combined-group key, or "platform" (Campaign.coach_id === null). */
  id: string;
  label: string;
  /** Display handles — empty for platform, one for a solo coach, two+ for a combined group. */
  handles: string[];
  /** The real Campaign.coach_id values this option matches. Empty for "platform" (which matches null). */
  coachIds: string[];
};

export const PLATFORM_CREATOR_ID = "platform";

/**
 * Creators the seed data and existing copy already treat as one community
 * (`SeedPlanSummary`'s "Jacob & Nuno, Jesse, Gabe, Nirv"). A UI-only pairing,
 * not a backend concept — keyed by handle since that's stable across
 * environments. A future fifth combined duo is a one-line addition here.
 */
export const COMBINED_CREATOR_GROUPS: { id: string; label: string; handles: string[] }[] = [
  { id: "jacob-nuno", label: "Jacob & Nuno", handles: ["jacoboestreichercoaching", "nunoliftz"] },
];

/** Builds the grouped, display-ready option list from `GET /options`'s raw coaches. */
export function buildCreatorOptions(
  coaches: RawCoach[],
  opts: { includeFitfo?: boolean } = {},
): CreatorOption[] {
  const { includeFitfo = true } = opts;
  const consumed = new Set<string>();
  const options: CreatorOption[] = [];

  for (const group of COMBINED_CREATOR_GROUPS) {
    const members = coaches.filter((c) => c.handle && group.handles.includes(c.handle));
    if (members.length === 0) continue;
    members.forEach((c) => consumed.add(c.id));
    options.push({
      id: group.id,
      label: group.label,
      handles: members.map((c) => c.handle as string),
      coachIds: members.map((c) => c.id),
    });
  }

  for (const coach of coaches) {
    if (consumed.has(coach.id)) continue;
    options.push({
      id: coach.id,
      label: coach.name,
      handles: coach.handle ? [coach.handle] : [],
      coachIds: [coach.id],
    });
  }

  // FitFo's own platform-wide bucket is rendered last everywhere it appears —
  // Home's rollup and this list both encode "~95% of usage is creator-scoped"
  // by keeping it visually and positionally secondary, not a peer.
  if (includeFitfo) {
    options.push({
      id: PLATFORM_CREATOR_ID,
      label: "FitFo (platform-wide)",
      handles: [],
      coachIds: [],
    });
  }

  return options;
}

/** True if a campaign's coach_id belongs to the given selection ("all" always matches). */
export function matchesCreatorSelection(
  coachId: string | null | undefined,
  selection: string | "all",
  options: CreatorOption[],
): boolean {
  if (selection === "all") return true;
  const option = options.find((o) => o.id === selection);
  // An unknown/stale selection degrades to showing everything rather than a
  // silently-empty screen.
  if (!option) return true;
  if (option.id === PLATFORM_CREATOR_ID) return !coachId;
  if (!coachId) return false;
  return option.coachIds.includes(coachId);
}

/** Looks up the display option for a campaign's raw coach_id — for a "Creator" column or rollup grouping. */
export function findCreatorOption(
  coachId: string | null | undefined,
  options: CreatorOption[],
): CreatorOption | undefined {
  if (!coachId) return options.find((o) => o.id === PLATFORM_CREATOR_ID);
  return options.find((o) => o.coachIds.includes(coachId));
}

/**
 * Best-effort coach id to pre-scope a "+ New campaign" action with. Only a
 * single-coach option resolves cleanly — "All creators" and a combined group
 * (e.g. "Jacob & Nuno" is two real coach ids under one UI label) are
 * ambiguous, so callers get `undefined` and should let the operator pick
 * explicitly rather than guessing wrong.
 */
export function resolveCreateCoachHint(
  selection: string | "all",
  options: CreatorOption[],
): string | null | undefined {
  if (selection === "all") return undefined;
  const option = options.find((o) => o.id === selection);
  if (!option) return undefined;
  if (option.id === PLATFORM_CREATOR_ID) return null;
  return option.coachIds.length === 1 ? option.coachIds[0] : undefined;
}

export function CreatorSwitcher(props: {
  coaches: RawCoach[];
  value: string | "all";
  onChange: (next: string | "all") => void;
  includeAll?: boolean;
  includeFitfo?: boolean;
}): React.JSX.Element {
  const { coaches, value, onChange, includeAll = true, includeFitfo = true } = props;
  const options = buildCreatorOptions(coaches, { includeFitfo });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedOption = value === "all" ? null : options.find((o) => o.id === value);
  const selectedLabel = value === "all" ? "All creators" : (selectedOption?.label ?? "Unknown creator");

  const pick = (next: string | "all") => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-left hover:border-border-soft"
      >
        <span className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Creator</span>
        <span className="font-display text-sm font-bold text-text-primary">{selectedLabel}</span>
        <ChevronDown className="h-3.5 w-3.5 text-text-muted" aria-hidden />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute right-0 z-20 mt-1 max-h-80 w-72 overflow-y-auto rounded-xl border border-border bg-surface-raised p-1 shadow-lg sm:left-0 sm:right-auto"
        >
          {includeAll ? (
            <SwitcherRow
              label="All creators"
              hint="Every creator plus FitFo, one flat view"
              selected={value === "all"}
              onClick={() => pick("all")}
            />
          ) : null}
          {options.map((option) => (
            <SwitcherRow
              key={option.id}
              label={option.label}
              hint={option.handles.length ? option.handles.map((h) => `@${h}`).join(" · ") : undefined}
              selected={value === option.id}
              onClick={() => pick(option.id)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SwitcherRow({
  label,
  hint,
  selected,
  onClick,
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${
        selected
          ? "bg-primary-soft text-primary-soft-text"
          : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
      }`}
    >
      <span className="min-w-0">
        <span className="block truncate font-medium">{label}</span>
        {hint ? <span className="block truncate text-[11px] text-text-muted">{hint}</span> : null}
      </span>
      {selected ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
    </button>
  );
}
