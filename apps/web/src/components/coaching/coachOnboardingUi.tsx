"use client";

import { Check, Plus, X } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

export const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-4 py-3 text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70";

export function StepShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div>
      {title ? (
        <h2
          className="text-[28px] font-bold leading-tight tracking-[-0.5px] text-text-primary sm:text-[32px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {title}
        </h2>
      ) : null}
      {subtitle ? (
        <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">{subtitle}</p>
      ) : null}
      <div className="mt-7 flex flex-col gap-5">{children}</div>
    </div>
  );
}

export function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium text-text-primary">
          {label}
          {required ? <span className="text-text-primary"> *</span> : null}
        </span>
        {hint ? <span className="text-[11.5px] font-normal text-text-muted">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

export function ChipRow({
  options,
  value,
  onPick,
}: {
  options: { value: string; label: string }[] | readonly { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onPick(o.value)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2.5 text-[13.5px] font-medium transition ${
              active
                ? "border-primary/55 bg-primary/10 text-primary-bright"
                : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
            }`}
          >
            {active ? <Check size={14} strokeWidth={2.5} /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function MultiChip({
  options,
  selected,
  onToggle,
  max,
}: {
  options: readonly string[];
  selected: string[];
  onToggle: (value: string) => void;
  max?: number;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = selected.includes(o);
        return (
          <button
            key={o}
            type="button"
            onClick={() => onToggle(o)}
            className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
              active
                ? "border-primary/55 bg-primary/10 text-primary-bright"
                : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
            } ${!active && max && selected.length >= max ? "opacity-40" : ""}`}
          >
            {active ? "✓ " : ""}
            {o}
          </button>
        );
      })}
    </div>
  );
}

export function ToggleField({
  label,
  hint,
  checked,
  onChange,
  className = "",
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  className?: string;
}) {
  return (
    <label
      className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-border-soft bg-surface-muted px-4 py-3.5 ${className}`.trim()}
    >
      <div className="min-w-0 flex-1">
        <span className="text-[13px] font-semibold text-text-primary">{label}</span>
        {hint ? <p className="mt-0.5 text-[12px] leading-snug text-text-muted">{hint}</p> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? "bg-primary" : "bg-border-soft"}`}
      >
        <span
          className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
            checked ? "left-[22px]" : "left-0.5"
          }`}
        />
      </button>
    </label>
  );
}

export function EditableList({
  items,
  onChange,
  placeholder,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {items.map((item, i) => (
        <div key={i} className="flex gap-2">
          <input
            value={item}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            placeholder={placeholder}
            className={`${inputCls} flex-1`}
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="rounded-xl border border-border-soft px-3 text-text-muted hover:text-red-400"
            aria-label="Remove"
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, ""])}
        className="inline-flex items-center gap-2 self-start rounded-full border border-border-soft px-4 py-2 text-[13px] font-medium text-text-secondary hover:border-primary/30"
      >
        <Plus size={14} /> Add
      </button>
    </div>
  );
}

export function TextList({
  items,
  onChange,
  placeholder,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
}) {
  return (
    <EditableList
      items={items.length ? items : [""]}
      onChange={(next) => onChange(next.filter((x) => x.trim() || next.length === 1))}
      placeholder={placeholder}
    />
  );
}

/**
 * Free-text tag input: typing a comma or Enter commits the current text as its
 * own chip (pasting "a, b, c" makes three chips). Each entry renders as a
 * distinct bubble so it's clear they're separate items.
 */
export function TagInput({
  items,
  onChange,
  placeholder,
  accent = false,
  icon,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  /** Orange "badge" styling so the chips read as a distinct kind of value. */
  accent?: boolean;
  /** Optional leading glyph inside each chip (e.g. a medal for certifications). */
  icon?: ReactNode;
}) {
  const [draft, setDraft] = useState("");

  const commit = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setDraft("");
      return;
    }
    const next = [...items];
    for (const part of parts) {
      if (!next.some((x) => x.toLowerCase() === part.toLowerCase())) {
        next.push(part);
      }
    }
    onChange(next);
    setDraft("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "," || e.key === "Enter") {
      e.preventDefault();
      commit(draft);
    } else if (e.key === "Backspace" && draft === "" && items.length > 0) {
      onChange(items.slice(0, -1));
    }
  };

  const chipCls = accent
    ? "border-primary/40 bg-primary/10 text-primary-bright"
    : "border-border-soft bg-surface text-text-secondary";

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border-soft bg-surface-muted p-2.5 transition focus-within:border-primary">
      {items.map((item, i) => (
        <span
          key={`${item}-${i}`}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold ${chipCls}`}
        >
          {icon ? <span className="text-[12px] leading-none">{icon}</span> : null}
          {item}
          <button
            type="button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="ml-0.5 opacity-70 transition hover:opacity-100"
            aria-label={`Remove ${item}`}
          >
            <X size={13} />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => {
          const v = e.target.value;
          // Pasting / typing a comma immediately splits into chips.
          if (v.includes(",")) commit(v);
          else setDraft(v);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => commit(draft)}
        placeholder={items.length ? "Add another…" : placeholder}
        className="min-w-[140px] flex-1 bg-transparent px-1.5 py-1 text-[15px] text-text-primary outline-none placeholder:text-text-muted/70"
      />
    </div>
  );
}

export function GroupedMultiChip({
  groups,
  selected,
  onToggle,
  max,
}: {
  groups: readonly { label: string; items: readonly string[] }[];
  selected: string[];
  onToggle: (value: string) => void;
  max?: number;
}) {
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">
            {g.label}
          </p>
          <div className="flex flex-wrap gap-2">
            {g.items.map((o) => {
              const active = selected.includes(o);
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => onToggle(o)}
                  className={`rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${
                    active
                      ? "border-primary/55 bg-primary/10 text-primary-bright"
                      : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                  } ${!active && max && selected.length >= max ? "opacity-40" : ""}`}
                >
                  {active ? "✓ " : ""}
                  {o}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
