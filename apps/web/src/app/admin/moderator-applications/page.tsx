"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

const API = "/api/admin/moderator-applications";

type ModeratorStatus = "new" | "reviewing" | "approved" | "rejected";

interface ModeratorApplication {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  city: string | null;
  country: string | null;
  timezone: string | null;
  fitfo_username: string | null;
  instagram: string | null;
  tiktok: string | null;
  linkedin: string | null;
  discord: string | null;
  portfolio_url: string | null;
  why_moderate: string;
  fitness_background: string;
  moderation_experience: string;
  communities_involved: string | null;
  hours_per_week: string;
  preferred_hours: string | null;
  reference_name: string | null;
  reference_contact: string | null;
  reference_relationship: string | null;
  scenario_spam: string;
  scenario_conflict: string;
  scenario_harassment: string;
  anything_else: string | null;
  read_community_rules: boolean;
  agree_guidelines: boolean;
  status: ModeratorStatus;
  admin_notes: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  created_at: string;
}

const STATUS_FILTERS: { id: ModeratorStatus | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "new", label: "New" },
  { id: "reviewing", label: "Reviewing" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];

const LONG_FIELDS: { key: keyof ModeratorApplication; label: string }[] = [
  { key: "why_moderate", label: "Why moderate" },
  { key: "fitness_background", label: "Fitness background" },
  { key: "moderation_experience", label: "Moderation experience" },
  { key: "communities_involved", label: "Communities involved" },
  { key: "scenario_spam", label: "Scenario: spam" },
  { key: "scenario_conflict", label: "Scenario: conflict" },
  { key: "scenario_harassment", label: "Scenario: harassment" },
  { key: "anything_else", label: "Anything else" },
];

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function statusClass(status: ModeratorStatus): string {
  switch (status) {
    case "approved":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "rejected":
      return "bg-red-500/15 text-red-300 border-red-500/30";
    case "reviewing":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    default:
      return "bg-primary-soft text-primary-soft-text border-primary-bright/30";
  }
}

function chipClass(active: boolean): string {
  return [
    "rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer select-none",
    active
      ? "bg-primary-soft text-primary-soft-text border border-primary-bright/40"
      : "bg-surface-muted text-text-secondary border border-border hover:border-border-soft",
  ].join(" ");
}

export default function ModeratorApplicationsPage() {
  const [items, setItems] = useState<ModeratorApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ModeratorStatus | "all">("new");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [reviewedBy, setReviewedBy] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query =
        statusFilter === "all" ? "" : `?status=${encodeURIComponent(statusFilter)}`;
      const res = await fetch(`${API}${query}`, { cache: "no-store" });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(data.applications ?? []);
      setNeedsLogin(false);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  );

  useEffect(() => {
    if (selected) {
      setNotesDraft(selected.admin_notes ?? "");
    }
  }, [selected]);

  const updateStatus = async (status: ModeratorStatus) => {
    if (!selected || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API}/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          admin_notes: notesDraft.trim() || null,
          reviewed_by: reviewedBy.trim() || null,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(body || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const updated = data.application as ModeratorApplication;
      setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  };

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Moderator applications"
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/community-moderator"
              target="_blank"
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
            >
              Open form
            </Link>
            <button
              onClick={() => void load()}
              disabled={loading}
              className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
            >
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>
        }
      >
        <Link
          href="/admin/users"
          className="mt-2 inline-block text-sm text-text-muted hover:text-text-primary"
        >
          ← Users
        </Link>
        <p className="mt-2 max-w-2xl text-sm text-text-muted">
          Review community moderator applicants before granting access. Check social
          links, scenario answers, and references to make sure they&apos;re good people.
        </p>
      </AdminPageHeader>

      <div className="mt-4 flex flex-wrap gap-2">
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            onClick={() => {
              setStatusFilter(filter.id);
              setSelectedId(null);
            }}
            className={chipClass(statusFilter === filter.id)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {error ? (
        <p className="mt-4 rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,360px)_1fr]">
        <section className="rounded-2xl border border-border bg-surface">
          <div className="border-b border-border px-4 py-3 text-sm font-medium text-text-primary">
            Queue ({items.length})
          </div>
          <div className="max-h-[70vh] overflow-y-auto divide-y divide-border">
            {loading && items.length === 0 ? (
              <p className="p-4 text-sm text-text-muted">Loading…</p>
            ) : items.length === 0 ? (
              <p className="p-4 text-sm text-text-muted">No applications in this queue.</p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full px-4 py-3 text-left transition hover:bg-surface-muted ${
                    selectedId === item.id ? "bg-surface-muted" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text-primary">{item.full_name}</p>
                      <p className="truncate text-xs text-text-muted">{item.email}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-text-muted">{fmtDate(item.created_at)}</p>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          {!selected ? (
            <p className="text-sm text-text-muted">Select an application to review.</p>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold text-text-primary">{selected.full_name}</h2>
                  <p className="text-sm text-text-muted">{fmtDate(selected.created_at)}</p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase ${statusClass(selected.status)}`}
                >
                  {selected.status}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Info label="Email" value={selected.email} href={`mailto:${selected.email}`} />
                <Info label="Phone" value={selected.phone} href={selected.phone ? `tel:${selected.phone}` : undefined} />
                <Info label="Location" value={[selected.city, selected.country].filter(Boolean).join(", ") || null} />
                <Info label="Timezone" value={selected.timezone} />
                <Info label="FitFo username" value={selected.fitfo_username} />
                <Info label="Discord" value={selected.discord} />
                <Info label="Instagram" value={selected.instagram} link />
                <Info label="TikTok" value={selected.tiktok} link />
                <Info label="LinkedIn" value={selected.linkedin} link />
                <Info label="Portfolio" value={selected.portfolio_url} link />
                <Info label="Hours / week" value={selected.hours_per_week} />
                <Info label="Online hours" value={selected.preferred_hours} />
              </div>

              {selected.reference_name ? (
                <div className="rounded-xl border border-border bg-surface-muted p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                    Reference
                  </p>
                  <p className="mt-2 text-sm text-text-primary">{selected.reference_name}</p>
                  <p className="text-sm text-text-secondary">{selected.reference_contact}</p>
                  <p className="text-sm text-text-muted">{selected.reference_relationship}</p>
                </div>
              ) : null}

              {LONG_FIELDS.map(({ key, label }) => {
                const value = selected[key];
                if (typeof value !== "string" || !value.trim()) return null;
                return (
                  <div key={key} className="rounded-xl border border-border bg-surface-muted p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                      {label}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
                      {value}
                    </p>
                  </div>
                );
              })}

              <div className="rounded-xl border border-border bg-surface-muted p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Admin review
                </p>
                <label className="mt-3 block text-sm text-text-secondary">
                  Reviewed by
                  <input
                    className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary"
                    value={reviewedBy}
                    onChange={(e) => setReviewedBy(e.target.value)}
                    placeholder="Your name"
                  />
                </label>
                <label className="mt-3 block text-sm text-text-secondary">
                  Internal notes
                  <textarea
                    className="mt-1 min-h-[100px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary"
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Vetting notes, red flags, follow-up questions..."
                  />
                </label>
                {selected.reviewed_at ? (
                  <p className="mt-2 text-xs text-text-muted">
                    Last reviewed {fmtDate(selected.reviewed_at)}
                    {selected.reviewed_by ? ` by ${selected.reviewed_by}` : ""}
                  </p>
                ) : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  <ActionButton
                    label="Mark reviewing"
                    disabled={saving}
                    onClick={() => void updateStatus("reviewing")}
                  />
                  <ActionButton
                    label="Approve"
                    tone="good"
                    disabled={saving}
                    onClick={() => void updateStatus("approved")}
                  />
                  <ActionButton
                    label="Reject"
                    tone="bad"
                    disabled={saving}
                    onClick={() => void updateStatus("rejected")}
                  />
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function Info({
  label,
  value,
  href,
  link,
}: {
  label: string;
  value: string | null;
  href?: string;
  link?: boolean;
}) {
  if (!value) {
    return (
      <div>
        <p className="text-[11px] uppercase tracking-wide text-text-muted">{label}</p>
        <p className="text-sm text-text-muted">—</p>
      </div>
    );
  }

  const url =
    link && !value.startsWith("http") && value.includes(".")
      ? `https://${value}`
      : link
        ? value.startsWith("http")
          ? value
          : undefined
        : href;

  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-text-muted">{label}</p>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-sm text-primary-bright underline underline-offset-2"
        >
          {value}
        </a>
      ) : (
        <p className="text-sm text-text-primary">{value}</p>
      )}
    </div>
  );
}

function ActionButton({
  label,
  onClick,
  disabled,
  tone = "neutral",
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "neutral" | "good" | "bad";
}) {
  const toneClass =
    tone === "good"
      ? "border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
      : tone === "bad"
        ? "border-red-500/40 text-red-300 hover:bg-red-500/10"
        : "border-border text-text-secondary hover:text-text-primary";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${toneClass}`}
    >
      {label}
    </button>
  );
}
