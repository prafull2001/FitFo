"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function ClientRosterPicker({
  clients,
  selectedIds,
  onChange,
  emptyMessage = "No clients on your roster yet.",
}: {
  clients: CohortClient[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  emptyMessage?: string;
}) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      `${clientLabel(c)} ${c.email ?? ""} ${c.tier ?? ""}`.toLowerCase().includes(q),
    );
  }, [clients, query]);

  const toggle = (id: string) => {
    onChange(
      selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id],
    );
  };

  if (clients.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border-soft px-4 py-6 text-center text-[13px] text-text-muted">
        {emptyMessage}
      </p>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-3.5 py-2.5">
        <Search size={15} className="shrink-0 text-text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search clients"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary outline-none placeholder:text-text-muted"
        />
      </div>

      <div className="mt-3 max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
        {filtered.map((client) => {
          const selected = selectedIds.includes(client.id);
          const name = clientLabel(client);
          return (
            <button
              key={client.id}
              type="button"
              onClick={() => toggle(client.id)}
              className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                selected
                  ? "border-primary/50 bg-primary-soft"
                  : "border-border-soft bg-surface hover:border-primary/30"
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${
                  selected ? "bg-primary/20 text-primary-bright" : "bg-surface-muted text-text-secondary"
                }`}
              >
                {clientInitials(name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-text-primary">{name}</span>
                <span className="block truncate text-[12px] text-text-muted">
                  {[client.email, client.tier, client.status].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  selected ? "border-primary bg-primary text-black" : "border-border-soft"
                }`}
              >
                {selected ? <Check size={12} strokeWidth={3} /> : null}
              </span>
            </button>
          );
        })}
        {filtered.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-text-muted">
            No clients match &ldquo;{query}&rdquo;.
          </p>
        ) : null}
      </div>

      {selectedIds.length > 0 ? (
        <p className="mt-2 text-[12.5px] text-text-muted">
          {selectedIds.length} client{selectedIds.length === 1 ? "" : "s"} selected
        </p>
      ) : null}
    </div>
  );
}
