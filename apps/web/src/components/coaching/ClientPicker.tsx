"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, Users } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

export function ClientPicker({
  clients,
  value,
  onChange,
}: {
  clients: CohortClient[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = clients.find((c) => c.id === value);

  const filtered = useMemo(() => {
    if (!query.trim()) return clients;
    const q = query.trim().toLowerCase();
    return clients.filter((c) =>
      `${clientLabel(c)} ${c.email ?? ""} ${c.tier ?? ""}`.toLowerCase().includes(q),
    );
  }, [clients, query]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  if (clients.length === 0) {
    return (
      <div className="flex min-w-[240px] items-center gap-3 rounded-xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted">
          <Users size={16} className="text-text-muted" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-text-secondary">No clients yet</p>
          <p className="text-xs text-text-muted">Clients appear here once they&apos;re on your roster.</p>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative min-w-[240px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex w-full items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-4 py-2.5 text-left text-sm transition hover:border-primary/40 focus:border-primary focus:outline-none"
      >
        <span className="min-w-0 flex-1 truncate font-medium text-text-primary">
          {selected ? clientLabel(selected) : "Select client"}
        </span>
        {selected?.tier ? (
          <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
            {selected.tier}
          </span>
        ) : null}
        <ChevronDown
          size={16}
          className={`shrink-0 text-text-muted transition ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 top-full z-30 mt-2 w-full min-w-[300px] overflow-hidden rounded-xl border border-border-soft bg-surface shadow-2xl shadow-black/50"
        >
          <div className="flex items-center gap-2 border-b border-border-soft px-3 py-2.5">
            <Search size={14} className="shrink-0 text-text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clients"
              className="min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
            />
          </div>
          <ul className="max-h-60 overflow-y-auto p-1.5">
            {filtered.map((c) => {
              const active = c.id === value;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChange(c.id);
                      setOpen(false);
                      setQuery("");
                    }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-surface-muted ${
                      active ? "bg-primary-soft" : ""
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-text-primary">
                        {clientLabel(c)}
                      </p>
                      <p className="truncate text-xs text-text-muted">
                        {[c.email, c.tier, c.status].filter(Boolean).join(" · ") || "—"}
                      </p>
                    </div>
                    {active ? <Check size={15} className="shrink-0 text-primary" /> : null}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-text-muted">No matches.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
