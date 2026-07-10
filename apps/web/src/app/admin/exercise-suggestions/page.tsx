"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminLoginGate } from "@/components/admin/AdminLoginGate";
import { ExerciseSqlQueryModal } from "@/components/admin/ExerciseSqlQueryModal";

const API = "/api/admin/exercise-suggestions";
const ADDED_KEEP = 20;

function parseApiError(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string") {
      if (parsed.detail === "Not Found") {
        return "Mark complete is unavailable — deploy the latest API, then refresh.";
      }
      return parsed.detail;
    }
  } catch {
    /* keep fallback */
  }
  return body.trim() || `Request failed (HTTP ${status}).`;
}

function sortAdded(items: ExerciseSuggestion[]): ExerciseSuggestion[] {
  return [...items].sort((a, b) => {
    const aTime = a.completed_at || a.created_at;
    const bTime = b.completed_at || b.created_at;
    return bTime.localeCompare(aTime);
  });
}

function partitionSuggestions(
  reviewRows: ExerciseSuggestion[],
  addedRows: ExerciseSuggestion[],
): { pending: ExerciseSuggestion[]; added: ExerciseSuggestion[] } {
  const byId = new Map<string, ExerciseSuggestion>();
  for (const row of [...reviewRows, ...addedRows]) {
    if (row?.id) byId.set(row.id, row);
  }

  const pending: ExerciseSuggestion[] = [];
  const added: ExerciseSuggestion[] = [];
  for (const row of byId.values()) {
    if (row.status === "added") {
      added.push(row);
    } else {
      pending.push(row);
    }
  }

  pending.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    pending,
    added: sortAdded(added).slice(0, ADDED_KEEP),
  };
}

interface ExerciseSuggestion {
  id: string;
  name: string;
  coarse_group: string | null;
  primary_muscles: string[] | null;
  secondary_muscles: string[] | null;
  muscle_groups: string[] | null;
  equipment: string[] | null;
  movement: string | null;
  unilateral: boolean | null;
  default_sets: number | null;
  default_reps: number | null;
  default_rest_sec: number | null;
  default_duration_sec: number | null;
  step_instructions: string | null;
  benefits: string | null;
  common_mistakes: string | null;
  about: string | null;
  movement_pattern: string | null;
  primary_muscle_group: string | null;
  media_url: string | null;
  submitter_email: string | null;
  status: string;
  created_at: string;
  completed_at: string | null;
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

function SuggestionCard({
  suggestion,
  actions,
  completedAt,
}: {
  suggestion: ExerciseSuggestion;
  actions?: ReactNode;
  completedAt?: string | null;
}) {
  return (
    <article className="rounded-2xl border border-border bg-surface p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-text-primary">
            {suggestion.name || "—"}
          </p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-text-secondary">
            {suggestion.submitter_email ? (
              <a
                href={`mailto:${suggestion.submitter_email}`}
                className="hover:text-text-primary"
              >
                {suggestion.submitter_email}
              </a>
            ) : (
              <span className="text-text-muted">Anonymous</span>
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {actions}
          <div className="text-right">
            <span className="inline-block rounded-full border border-sky-700/50 bg-sky-950/40 px-2.5 py-0.5 text-xs font-medium capitalize text-sky-300">
              {suggestion.status}
            </span>
            <p className="mt-1 text-xs text-text-muted">
              {completedAt
                ? `Marked complete ${fmtDate(completedAt)}`
                : `Submitted ${fmtDate(suggestion.created_at)}`}
            </p>
          </div>
        </div>
      </header>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {suggestion.coarse_group ? (
          <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs capitalize text-primary">
            {suggestion.coarse_group} (category)
          </span>
        ) : null}
        {(
          suggestion.primary_muscles?.length
            ? suggestion.primary_muscles
            : (suggestion.muscle_groups ?? []).filter(
                (g) => g !== suggestion.coarse_group,
              )
        ).map((g) => (
          <span
            key={`primary-${g}`}
            className="rounded-full bg-primary/15 px-2 py-0.5 text-xs capitalize text-primary"
          >
            {g}
          </span>
        ))}
        {(suggestion.secondary_muscles ?? []).map((g) => (
          <span
            key={`secondary-${g}`}
            className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs capitalize text-text-secondary"
          >
            {g} (secondary)
          </span>
        ))}
        {(suggestion.equipment ?? []).map((e) => (
          <span
            key={e}
            className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-text-secondary"
          >
            {e}
          </span>
        ))}
        {suggestion.movement ? (
          <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs capitalize text-text-secondary">
            {suggestion.movement}
          </span>
        ) : null}
        {suggestion.unilateral != null ? (
          <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-text-secondary">
            {suggestion.unilateral ? "One side at a time" : "Both sides together"}
          </span>
        ) : null}
      </div>

      {(suggestion.default_sets ||
        suggestion.default_reps ||
        suggestion.default_rest_sec ||
        suggestion.default_duration_sec) && (
        <p className="mt-3 text-sm text-text-secondary">
          {[
            suggestion.default_sets ? `${suggestion.default_sets} sets` : null,
            suggestion.default_reps ? `${suggestion.default_reps} reps` : null,
            suggestion.default_rest_sec
              ? `${suggestion.default_rest_sec}s rest`
              : null,
            suggestion.default_duration_sec
              ? `${suggestion.default_duration_sec}s duration`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      {(suggestion.movement_pattern || suggestion.primary_muscle_group) && (
        <p className="mt-2 text-xs text-text-muted">
          {[
            suggestion.movement_pattern
              ? `Pattern: ${suggestion.movement_pattern.replace(/_/g, " ")}`
              : null,
            suggestion.primary_muscle_group
              ? `Muscle group: ${suggestion.primary_muscle_group.replace(/_/g, " ")}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      <dl className="mt-4 space-y-2.5 border-t border-border-soft pt-4">
        {LONG_FIELDS.map(({ key, label }) => {
          const text = suggestion[key];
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
        {suggestion.media_url ? (
          <div>
            <dt className="text-xs text-text-muted">Image / video</dt>
            <dd className="text-sm">
              <a
                href={suggestion.media_url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-primary underline underline-offset-2"
              >
                {suggestion.media_url}
              </a>
            </dd>
          </div>
        ) : null}
      </dl>
    </article>
  );
}

export default function ExerciseSuggestionsPage() {
  const [items, setItems] = useState<ExerciseSuggestion[]>([]);
  const [addedItems, setAddedItems] = useState<ExerciseSuggestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [sqlSuggestion, setSqlSuggestion] = useState<ExerciseSuggestion | null>(
    null,
  );
  const [completingId, setCompletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [reviewRes, addedRes] = await Promise.all([
        fetch(`${API}?queue=review`, { cache: "no-store" }),
        fetch(`${API}?queue=added&limit=20`, { cache: "no-store" }),
      ]);
      if (reviewRes.status === 401 || addedRes.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!reviewRes.ok) throw new Error(`HTTP ${reviewRes.status}`);
      if (!addedRes.ok) throw new Error(`HTTP ${addedRes.status}`);
      const reviewData = await reviewRes.json();
      const addedData = await addedRes.json();
      const { pending, added } = partitionSuggestions(
        reviewData.suggestions ?? [],
        addedData.suggestions ?? [],
      );
      setItems(pending);
      setAddedItems(added);
      setTotal(pending.length);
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

  const markComplete = async (suggestion: ExerciseSuggestion) => {
    if (completingId) return;
    setCompletingId(suggestion.id);
    setError(null);
    try {
      const res = await fetch(`${API}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suggestion_id: suggestion.id }),
      });
      if (res.status === 401) {
        setNeedsLogin(true);
        return;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(parseApiError(body, res.status));
      }
      await load();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setCompletingId(null);
    }
  };

  const groupTally = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of items) {
      const key = s.coarse_group ?? s.muscle_groups?.[0];
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  if (needsLogin) return <AdminLoginGate />;

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS.replace("max-w-[1600px]", "max-w-5xl")}>
      <AdminPageHeader
        title="Suggestions"
        description="Pending submissions stay in the review list. Mark complete after adding to Supabase — they move to Added workouts (20 most recent kept) and the submitter gets an email."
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

      <section className="mt-6 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium text-text-primary">
            Muscle groups people want
          </p>
          <span className="text-xs text-text-muted">{total} pending</span>
        </div>
        {groupTally.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">No pending submissions.</p>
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

      <section className="mt-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-text-secondary">
            Pending suggestions
          </h2>
          <span className="text-xs text-text-muted">
            Not yet marked complete
          </span>
        </div>
        {!loading && items.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
            No pending exercise suggestions.
          </div>
        ) : (
          items.map((s) => (
            <SuggestionCard
              key={s.id}
              suggestion={s}
              actions={
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSqlSuggestion(s)}
                    className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
                  >
                    Get SQL Query
                  </button>
                  <button
                    type="button"
                    onClick={() => void markComplete(s)}
                    disabled={completingId === s.id}
                    className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-bright disabled:opacity-50"
                  >
                    {completingId === s.id ? "Completing…" : "Mark complete"}
                  </button>
                </div>
              }
            />
          ))
        )}
      </section>

      <section className="mt-10 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-text-secondary">
            Added workouts
          </h2>
          <span className="text-xs text-text-muted">
            20 most recently marked complete
          </span>
        </div>
        {!loading && addedItems.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface p-6 text-center text-sm text-text-secondary">
            Mark a suggestion complete and it will appear here.
          </div>
        ) : (
          addedItems.map((s) => (
            <SuggestionCard
              key={s.id}
              suggestion={s}
              completedAt={s.completed_at}
              actions={
                <button
                  type="button"
                  onClick={() => setSqlSuggestion(s)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary"
                >
                  Get SQL Query
                </button>
              }
            />
          ))
        )}
      </section>

      {sqlSuggestion ? (
        <ExerciseSqlQueryModal
          suggestion={sqlSuggestion}
          open
          onClose={() => setSqlSuggestion(null)}
        />
      ) : null}
    </main>
  );
}
