"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";

const API = "/api/admin/exercise-suggestions";

interface ExerciseSuggestion {
  id: string;
  name: string;
  muscle_groups: string[] | null;
  equipment: string[] | null;
  movement: string | null;
  unilateral: boolean | null;
  default_sets: number | null;
  default_reps: number | null;
  default_rest_sec: number | null;
  step_instructions: string | null;
  benefits: string | null;
  common_mistakes: string | null;
  about: string | null;
  media_url: string | null;
  submitter_email: string | null;
  status: string;
  created_at: string;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

const LONG_FIELDS: { key: keyof ExerciseSuggestion; label: string }[] = [
  { key: "step_instructions", label: "How to do it" },
  { key: "benefits", label: "Why it's great" },
  { key: "common_mistakes", label: "Common mistakes" },
  { key: "about", label: "Anything else" },
];

export default function ExerciseSuggestionsPage() {
  const [items, setItems] = useState<ExerciseSuggestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setItems(data.suggestions ?? []);
      setTotal(data.total ?? (data.suggestions?.length || 0));
      setNeedsLogin(false);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Which muscle groups the community wants more of.
  const groupTally = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of items) {
      for (const g of s.muscle_groups ?? []) {
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS.replace("max-w-[1600px]", "max-w-5xl")}>
      <AdminPageHeader
        title="Exercise suggestions"
        description="Community submissions from fitfo.app/exercise-suggestion. Review only — nothing is added to the exercise catalog automatically."
        actions={
          <button
            onClick={() => void load()}
            disabled={loading}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        }
      />

      {/* Requested muscle groups */}
      <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-text-primary">
            Muscle groups people want
          </p>
          <span className="text-xs text-text-muted">{total} total</span>
        </div>
        {groupTally.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">No submissions yet.</p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2">
            {groupTally.map(([group, count]) => (
              <li
                key={group}
                className="flex items-center gap-2 rounded-full border border-border bg-surface-muted px-3 py-1 text-xs text-text-secondary"
              >
                <span className="font-medium capitalize text-text-primary">
                  {group}
                </span>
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
            No exercise suggestions yet.
          </div>
        ) : (
          items.map((s) => (
            <article
              key={s.id}
              className="rounded-2xl border border-border bg-surface p-5"
            >
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-semibold text-text-primary">
                    {s.name || "—"}
                  </p>
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-text-secondary">
                    {s.submitter_email ? (
                      <a
                        href={`mailto:${s.submitter_email}`}
                        className="hover:text-text-primary"
                      >
                        {s.submitter_email}
                      </a>
                    ) : (
                      <span className="text-text-muted">Anonymous</span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  <span className="inline-block rounded-full border border-sky-700/50 bg-sky-950/40 px-2.5 py-0.5 text-xs font-medium capitalize text-sky-300">
                    {s.status}
                  </span>
                  <p className="mt-1 text-xs text-text-muted">
                    {fmtDate(s.created_at)}
                  </p>
                </div>
              </header>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {(s.muscle_groups ?? []).map((g) => (
                  <span
                    key={g}
                    className="rounded-full bg-primary/15 px-2 py-0.5 text-xs capitalize text-primary"
                  >
                    {g}
                  </span>
                ))}
                {(s.equipment ?? []).map((e) => (
                  <span
                    key={e}
                    className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-text-secondary"
                  >
                    {e}
                  </span>
                ))}
                {s.movement ? (
                  <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs capitalize text-text-secondary">
                    {s.movement}
                  </span>
                ) : null}
                {s.unilateral != null ? (
                  <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-text-secondary">
                    {s.unilateral ? "One side at a time" : "Both sides together"}
                  </span>
                ) : null}
              </div>

              {(s.default_sets || s.default_reps || s.default_rest_sec) && (
                <p className="mt-3 text-sm text-text-secondary">
                  {[
                    s.default_sets ? `${s.default_sets} sets` : null,
                    s.default_reps ? `${s.default_reps} reps` : null,
                    s.default_rest_sec ? `${s.default_rest_sec}s rest` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}

              <dl className="mt-4 space-y-2.5 border-t border-border-soft pt-4">
                {LONG_FIELDS.map(({ key, label }) => {
                  const text = s[key];
                  if (!text || typeof text !== "string") return null;
                  return (
                    <div key={key}>
                      <dt className="text-xs text-text-muted">{label}</dt>
                      <dd className="whitespace-pre-wrap text-sm text-text-primary">
                        {text}
                      </dd>
                    </div>
                  );
                })}
                {s.media_url ? (
                  <div>
                    <dt className="text-xs text-text-muted">Image / video</dt>
                    <dd className="text-sm">
                      <a
                        href={s.media_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all text-primary underline underline-offset-2"
                      >
                        {s.media_url}
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </article>
          ))
        )}
      </section>
    </main>
  );
}
