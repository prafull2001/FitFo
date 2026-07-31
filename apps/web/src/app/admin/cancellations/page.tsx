"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

const API = "/api/admin/cancellations";

interface CancellationAnswer {
  question?: string;
  value?: string;
  values?: string[];
  other?: string;
}

interface Cancellation {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  wants_cancellation: boolean;
  cancel_reason: string | null;
  answers: Record<string, CancellationAnswer> | null;
  user_agent: string | null;
  created_at: string;
  product?: string | null;
  source?: string | null;
}

type ProductFilter = "coaching" | "pro" | "all";

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function answerText(a: CancellationAnswer): string {
  const parts: string[] = [];
  if (a.values?.length) parts.push(a.values.join(", "));
  if (a.value) parts.push(a.value);
  if (a.other) parts.push(`“${a.other}”`);
  return parts.join(" · ");
}

export default function CancellationsPage() {
  const [items, setItems] = useState<Cancellation[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [product, setProduct] = useState<ProductFilter>("coaching");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API}?product=${product}`, { cache: "no-store" });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(data.cancellations ?? []);
      setTotal(data.total ?? (data.cancellations?.length || 0));
      setNeedsLogin(false);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [product]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tally of cancel reasons — the "why are people canceling" headline.
  const reasonTally = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of items) {
      const key = (c.cancel_reason || "Not given").trim() || "Not given";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS.replace("max-w-[1600px]", "max-w-5xl")}>
      <AdminPageHeader
        title="Cancellations"
        actions={
          <button
            onClick={() => void load()}
            disabled={loading}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        }
      >
        <Link
          href="/admin/users"
          className="mt-2 inline-block text-sm text-text-muted hover:text-text-primary"
        >
          ← Users
        </Link>
      </AdminPageHeader>

      <div className="mt-4 flex flex-wrap gap-2">
        {(
          [
            ["coaching", "Coaching (exit interview)"],
            ["pro", "FitFo Pro"],
            ["all", "All"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setProduct(id)}
            className={
              product === id
                ? "rounded-full border border-primary bg-primary/15 px-3 py-1 text-xs font-semibold text-primary"
                : "rounded-full border border-border px-3 py-1 text-xs text-text-secondary hover:text-text-primary"
            }
          >
            {label}
          </button>
        ))}
      </div>

      {/* Why people cancel */}
      <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-text-primary">
            Why people cancel
          </p>
          <span className="text-xs text-text-muted">{total} total</span>
        </div>
        {reasonTally.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">No submissions yet.</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {reasonTally.map(([reason, count]) => (
              <li
                key={reason}
                className="flex items-center gap-2 rounded-full border border-border bg-surface-muted px-3 py-1 text-xs text-text-secondary"
              >
                <span className="font-medium text-text-primary">{reason}</span>
                <span className="rounded-full bg-primary/15 px-1.5 text-primary">
                  {count}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error && (
        <div className="mt-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Submissions */}
      <section className="mt-6 space-y-4">
        {!loading && items.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
            No cancellations yet.
          </div>
        ) : (
          items.map((c) => (
            <article
              key={c.id}
              className="rounded-2xl border border-border bg-surface p-5"
            >
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-semibold text-text-primary">
                    {c.name || "—"}
                  </p>
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-text-secondary">
                    {c.email ? (
                      <a
                        href={`mailto:${c.email}`}
                        className="hover:text-text-primary"
                      >
                        {c.email}
                      </a>
                    ) : null}
                    {c.phone ? (
                      <a
                        href={`tel:${c.phone}`}
                        className="hover:text-text-primary"
                      >
                        {c.phone}
                      </a>
                    ) : null}
                  </p>
                </div>
                <div className="text-right">
                  {c.cancel_reason ? (
                    <span className="inline-block rounded-full border border-amber-700/50 bg-amber-950/40 px-2.5 py-0.5 text-xs font-medium text-amber-300">
                      {c.cancel_reason}
                    </span>
                  ) : null}
                  <p className="mt-1 text-xs text-text-muted">
                    {fmtDate(c.created_at)}
                  </p>
                </div>
              </header>

              {c.answers && Object.keys(c.answers).length > 0 ? (
                <dl className="mt-4 space-y-2.5 border-t border-border-soft pt-4">
                  {Object.entries(c.answers).map(([key, a]) => {
                    const text = answerText(a);
                    if (!text) return null;
                    return (
                      <div key={key}>
                        <dt className="text-xs text-text-muted">
                          {a.question || key}
                        </dt>
                        <dd className="text-sm text-text-primary">{text}</dd>
                      </div>
                    );
                  })}
                </dl>
              ) : (
                <p className="mt-3 text-sm text-text-muted">
                  No interview answers (cancel only).
                </p>
              )}
            </article>
          ))
        )}
      </section>
    </main>
  );
}
