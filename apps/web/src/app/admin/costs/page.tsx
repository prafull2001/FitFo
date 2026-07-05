"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";

import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";
import { AdminPageHeader, ADMIN_PAGE_MAIN_WIDE_CLASS } from "@/components/admin/AdminPageHeader";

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

export default function AdminCostsPage() {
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

  const categoryBreakdown = useMemo(() => {
    if (!overview) return [];
    return [...overview.by_category_mtd].sort(
      (a, b) => b.amount_cents - a.amount_cents,
    );
  }, [overview]);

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
    <main className={`${ADMIN_PAGE_MAIN_WIDE_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader
        title="Company costs"
        description="Track operating spend, monthly burn, and costs by category. Add invoices, SaaS bills, payroll, and payment fees as you pay them."
      />

      {loading ? (
        <p className="mt-6 text-sm text-text-muted">Loading costs…</p>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {overview ? (
        <>
          <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard label="Month to date" value={money(overview.totals.mtd_cents)} />
            <StatCard label="Last 30 days" value={money(overview.totals.last_30_cents)} />
            <StatCard
              label="Est. monthly burn"
              value={money(overview.totals.estimated_monthly_burn_cents)}
              hint="Monthly + annual/12 recurring items"
            />
            <StatCard label="Year to date" value={money(overview.totals.ytd_cents)} />
            <StatCard label="All time" value={money(overview.totals.all_time_cents)} />
          </section>

          {categoryBreakdown.length > 0 ? (
            <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
              <h2 className="font-display text-lg font-bold text-text-primary">
                This month by category
              </h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {categoryBreakdown.map((row) => (
                  <span
                    key={row.category}
                    className="inline-flex items-center gap-2 rounded-full border border-border-soft bg-surface-muted px-3 py-1.5 text-sm"
                  >
                    <span className="text-text-secondary">
                      {CATEGORY_LABELS[row.category]}
                    </span>
                    <span className="font-semibold text-text-primary">
                      {money(row.amount_cents)}
                    </span>
                  </span>
                ))}
              </div>
            </section>
          ) : null}

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">Add cost</h2>
            <p className="mt-1 text-sm text-text-muted">
              Log a bill when it hits — Supabase, Vercel, Resend, payroll, ads, legal, etc.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Category">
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
              </Field>
              <Field label="Vendor">
                <input
                  className={INPUT_CLASS}
                  placeholder="Supabase, OpenAI, Gusto…"
                  value={form.vendor}
                  onChange={(e) => setForm((prev) => ({ ...prev, vendor: e.target.value }))}
                />
              </Field>
              <Field label="Amount (USD)">
                <input
                  className={INPUT_CLASS}
                  inputMode="decimal"
                  placeholder="250"
                  value={form.amount}
                  onChange={(e) => setForm((prev) => ({ ...prev, amount: e.target.value }))}
                />
              </Field>
              <Field label="Description">
                <input
                  className={INPUT_CLASS}
                  placeholder="Pro plan — March"
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                />
              </Field>
              <Field label="Cost date">
                <input
                  className={INPUT_CLASS}
                  type="date"
                  value={form.cost_date}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, cost_date: e.target.value }))
                  }
                />
              </Field>
              <Field label="Recurrence">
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
              </Field>
              <Field label="Notes">
                <input
                  className={`${INPUT_CLASS} sm:col-span-2 lg:col-span-3`}
                  placeholder="Invoice #, card used, renewal date…"
                  value={form.notes}
                  onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
                />
              </Field>
            </div>

            <button
              type="button"
              disabled={busy}
              className="mt-4 h-10 rounded-lg bg-primary px-5 text-sm font-semibold text-black disabled:opacity-40"
              onClick={() => void handleAdd()}
            >
              Add cost
            </button>
          </section>

          <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold text-text-primary">All costs</h2>
            {overview.items.length === 0 ? (
              <p className="mt-4 text-sm text-text-muted">
                No costs logged yet. Add your first bill above.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border-soft text-xs uppercase tracking-wide text-text-muted">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Category</th>
                      <th className="px-3 py-2 font-medium">Vendor</th>
                      <th className="px-3 py-2 font-medium">Description</th>
                      <th className="px-3 py-2 font-medium">Recurrence</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="px-3 py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {overview.items.map((item) => (
                      <tr key={item.id} className="border-b border-border-soft/60">
                        <td className="px-3 py-3 text-text-secondary">{item.cost_date}</td>
                        <td className="px-3 py-3 text-text-primary">
                          {CATEGORY_LABELS[item.category]}
                        </td>
                        <td className="px-3 py-3 text-text-secondary">
                          {item.vendor || "—"}
                        </td>
                        <td className="px-3 py-3 text-text-primary">
                          <div>{item.description}</div>
                          {item.notes ? (
                            <div className="mt-0.5 text-xs text-text-muted">{item.notes}</div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-text-secondary">
                          {RECURRENCE_LABELS[item.recurrence]}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-text-primary">
                          {money(item.amount_cents)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            aria-label={`Delete ${item.description}`}
                            className="rounded-lg p-2 text-text-muted hover:bg-red-500/10 hover:text-red-300"
                            onClick={() => setDeleteId(item.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}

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
    </main>
  );
}

const INPUT_CLASS =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50";

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-text-muted">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold text-text-primary">{value}</p>
      {hint ? <p className="mt-1 text-xs text-text-muted">{hint}</p> : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-text-secondary">{label}</span>
      {children}
    </label>
  );
}
