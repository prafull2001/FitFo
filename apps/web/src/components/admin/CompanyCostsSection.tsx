"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";
import { SectionShell } from "@/components/admin/BusinessDashboard";

const API = "/api/admin/costs";

type CostCategory =
  | "infrastructure"
  | "tooling"
  | "marketing"
  | "payroll"
  | "legal"
  | "payments"
  | "other";

type RecurrenceType = "one_time" | "monthly" | "annual";

interface CompanyCost {
  id: string;
  category: CostCategory;
  vendor: string | null;
  description: string;
  amount_cents: number;
  currency: string;
  cost_date: string;
  recurrence: RecurrenceType;
  source: string;
  external_ref: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface CostsOverview {
  totals: {
    mtd_cents: number;
    last_30_cents: number;
    ytd_cents: number;
    estimated_monthly_burn_cents: number;
    all_time_cents: number;
  };
  by_category_mtd: Array<{ category: CostCategory; amount_cents: number }>;
  categories: CostCategory[];
  recurrence_types: RecurrenceType[];
  items: CompanyCost[];
}

const CATEGORY_LABELS: Record<CostCategory, string> = {
  infrastructure: "Infrastructure",
  tooling: "Tooling",
  marketing: "Marketing",
  payroll: "Payroll",
  legal: "Legal",
  payments: "Payment fees",
  other: "Other",
};

const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  one_time: "One-time",
  monthly: "Monthly",
  annual: "Annual",
};

const INPUT_CLASS =
  "h-10 w-full rounded-lg border border-border-soft bg-surface px-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary/40";

function money(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

const EMPTY_FORM = {
  category: "infrastructure" as CostCategory,
  vendor: "",
  description: "",
  amount: "",
  cost_date: todayIso(),
  recurrence: "one_time" as RecurrenceType,
  notes: "",
};

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted">
        {label}
      </p>
      <p className="mt-1 font-display text-2xl font-bold tracking-tight text-text-primary">
        {value}
      </p>
    </div>
  );
}

export function CompanyCostsSection() {
  const [overview, setOverview] = useState<CostsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(json?.detail || `Load failed (${res.status})`);
      }
      setOverview((await res.json()) as CostsOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load costs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async () => {
    const amount = Number(form.amount);
    if (!form.description.trim() || !Number.isFinite(amount) || amount < 0) {
      setError("Enter a description and a valid amount.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: form.category,
          vendor: form.vendor.trim() || null,
          description: form.description.trim(),
          amount_cents: Math.round(amount * 100),
          cost_date: form.cost_date,
          recurrence: form.recurrence,
          notes: form.notes.trim() || null,
        }),
      });
      const json = (await res.json()) as { detail?: string };
      if (!res.ok) {
        throw new Error(json.detail || `Save failed (${res.status})`);
      }
      setForm({ ...EMPTY_FORM, cost_date: todayIso() });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save cost.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API}/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new Error(json?.detail || `Delete failed (${res.status})`);
      }
      setDeleteId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete cost.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionShell
      id="business-costs"
      title="Company costs"
      description="Operating spend and monthly burn."
    >
      <div className="px-5 py-5 sm:px-6">
        {loading ? <p className="text-sm text-text-muted">Loading…</p> : null}

        {error ? (
          <div className="mb-4 rounded-lg border border-red-500/25 bg-red-500/8 px-3 py-2 text-sm text-red-300">
            {error}
          </div>
        ) : null}

        {overview ? (
          <>
            <section className="flex flex-wrap items-baseline gap-x-10 gap-y-3">
              <Metric label="Month to date" value={money(overview.totals.mtd_cents)} />
              <Metric
                label="Est. burn"
                value={`${money(overview.totals.estimated_monthly_burn_cents)}/mo`}
              />
              <Metric label="All time" value={money(overview.totals.all_time_cents)} />
            </section>

            <section className="mt-8">
              <form
                className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_6.5rem_8.5rem_8.5rem_9.5rem_auto]"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleAdd();
                }}
              >
                <input
                  className={INPUT_CLASS}
                  placeholder="Description"
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                />
                <input
                  className={INPUT_CLASS}
                  placeholder="Vendor (optional)"
                  value={form.vendor}
                  onChange={(e) => setForm((prev) => ({ ...prev, vendor: e.target.value }))}
                />
                <input
                  className={INPUT_CLASS}
                  inputMode="decimal"
                  placeholder="Amount"
                  value={form.amount}
                  onChange={(e) => setForm((prev) => ({ ...prev, amount: e.target.value }))}
                />
                <select
                  className={INPUT_CLASS}
                  value={form.category}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      category: e.target.value as CostCategory,
                    }))
                  }
                >
                  {overview.categories.map((category) => (
                    <option key={category} value={category}>
                      {CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
                <select
                  className={INPUT_CLASS}
                  value={form.recurrence}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      recurrence: e.target.value as RecurrenceType,
                    }))
                  }
                >
                  {overview.recurrence_types.map((recurrence) => (
                    <option key={recurrence} value={recurrence}>
                      {RECURRENCE_LABELS[recurrence]}
                    </option>
                  ))}
                </select>
                <input
                  className={INPUT_CLASS}
                  type="date"
                  value={form.cost_date}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, cost_date: e.target.value }))
                  }
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-black disabled:opacity-40 sm:col-span-2 xl:col-span-1"
                >
                  Add
                </button>
              </form>
            </section>

            <section className="mt-10">
              {overview.items.length === 0 ? (
                <p className="text-sm text-text-muted">No costs yet.</p>
              ) : (
                <ul className="divide-y divide-border-soft">
                  {overview.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center gap-4 py-3 first:pt-0"
                    >
                      <span className="w-24 shrink-0 text-xs tabular-nums text-text-muted">
                        {item.cost_date}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text-primary">
                          {item.description}
                        </p>
                        <p className="truncate text-xs text-text-muted">
                          {[item.vendor, CATEGORY_LABELS[item.category], RECURRENCE_LABELS[item.recurrence]]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-text-primary">
                        {money(item.amount_cents)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete ${item.description}`}
                        className="shrink-0 rounded-md p-1.5 text-text-muted transition hover:text-red-300"
                        onClick={() => setDeleteId(item.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>

      <AdminConfirmModal
        open={deleteId !== null}
        title="Delete this cost?"
        confirmLabel="Delete"
        variant="danger"
        busy={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (!deleteId) return;
          const id = deleteId;
          setDeleteId(null);
          void handleDelete(id);
        }}
      >
        This removes the entry from your burn tracking. It cannot be undone.
      </AdminConfirmModal>
    </SectionShell>
  );
}
