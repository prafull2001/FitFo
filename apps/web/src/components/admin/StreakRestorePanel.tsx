"use client";

import { useCallback, useEffect, useState } from "react";
import { Flame, Loader2, RefreshCw } from "lucide-react";

interface StreakOverview {
  user_id: string;
  timezone: string;
  today_local: string;
  streak: { current_days: number; longest_days: number };
  workout_day_count: number;
  suggested_target_days: number;
}

interface StreakPreview {
  target_days: number;
  before: { current_days: number; longest_days: number };
  after: { current_days: number; longest_days: number };
  days_to_backfill: string[];
  backfill_count: number;
  restored?: boolean;
  message?: string;
}

async function streakApi<T>(
  path: string,
  userId: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`/api/admin/users/streak/${path}`, {
    method: "POST",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    body: init?.body ?? JSON.stringify({ user_id: userId }),
  });
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
    throw new Error(detail);
  }
  return body as T;
}

export function StreakRestorePanel({
  userId,
  onUpdated,
}: {
  userId: string;
  onUpdated: () => void;
}) {
  const [overview, setOverview] = useState<StreakOverview | null>(null);
  const [preview, setPreview] = useState<StreakPreview | null>(null);
  const [targetDays, setTargetDays] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await streakApi<StreakOverview>("overview", userId);
      setOverview(data);
      setTargetDays(String(data.suggested_target_days));
      setPreview(null);
      setSuccess(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load streak.");
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const parsedTarget = Number.parseInt(targetDays, 10);

  const runPreview = async () => {
    if (!Number.isFinite(parsedTarget) || parsedTarget < 1) {
      setError("Enter a valid streak day count.");
      return;
    }
    setPreviewing(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await streakApi<StreakPreview>("preview", userId, {
        body: JSON.stringify({
          user_id: userId,
          target_days: parsedTarget,
          note: note.trim() || null,
        }),
      });
      setPreview(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Preview failed.";
      if (message.includes("without exceeding")) {
        setError(
          "Streak restore backend is out of date. Redeploy apps/api, or add SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to the web app env.",
        );
      } else {
        setError(message);
      }
    } finally {
      setPreviewing(false);
    }
  };

  const runRestore = async () => {
    if (!Number.isFinite(parsedTarget) || parsedTarget < 1) {
      setError("Enter a valid streak day count.");
      return;
    }

    setRestoring(true);
    setError(null);
    setSuccess(null);
    try {
      let previewData = preview;
      if (!previewData) {
        previewData = await streakApi<StreakPreview>("preview", userId, {
          body: JSON.stringify({
            user_id: userId,
            target_days: parsedTarget,
            note: note.trim() || null,
          }),
        });
        setPreview(previewData);
      }

      const confirmed = window.confirm(
        `Backfill ${previewData.backfill_count} workout day(s) to set a ${parsedTarget}-day streak?`,
      );
      if (!confirmed) {
        return;
      }

      const data = await streakApi<StreakPreview>("restore", userId, {
        body: JSON.stringify({
          user_id: userId,
          target_days: parsedTarget,
          note: note.trim() || null,
        }),
      });
      setPreview(data);
      setSuccess(data.message ?? "Streak restored.");
      await loadOverview();
      onUpdated();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Restore failed.";
      if (message.includes("without exceeding")) {
        setError(
          "Streak restore backend is out of date. Redeploy apps/api, or add SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to the web app env.",
        );
      } else {
        setError(message);
      }
    } finally {
      setRestoring(false);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-primary">
            <Flame className="h-3.5 w-3.5" />
            Streak restore
          </h3>
          <p className="mt-1 text-sm text-text-secondary">
            Sets streak to the exact target by backfilling the last N local days through today.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="rounded-md border border-border px-2 py-1 text-xs text-text-secondary hover:bg-surface-muted"
          disabled={loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {loading ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-text-secondary">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading streak…
        </div>
      ) : overview ? (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-surface-muted px-2.5 py-1 text-text">
              Current {overview.streak.current_days}d
            </span>
            <span className="rounded-full bg-surface-muted px-2.5 py-1 text-text">
              Best {overview.streak.longest_days}d
            </span>
            <span className="rounded-full bg-surface-muted px-2.5 py-1 text-text-secondary">
              {overview.workout_day_count} workout days logged
            </span>
            <span className="rounded-full bg-surface-muted px-2.5 py-1 text-text-secondary">
              {overview.timezone}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-[140px_1fr] sm:items-center">
            <label className="text-sm text-text-secondary" htmlFor={`streak-target-${userId}`}>
              Target streak
            </label>
            <input
              id={`streak-target-${userId}`}
              type="number"
              min={1}
              max={365}
              value={targetDays}
              onChange={(event) => setTargetDays(event.target.value)}
              className="rounded-md border border-border bg-background px-3 py-2 text-sm text-text"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
            <label className="text-sm text-text-secondary" htmlFor={`streak-note-${userId}`}>
              Admin note
            </label>
            <input
              id={`streak-note-${userId}`}
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Optional reason for audit trail"
              className="rounded-md border border-border bg-background px-3 py-2 text-sm text-text"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={previewing || restoring}
              className="rounded-md border border-border px-3 py-2 text-sm font-medium text-text hover:bg-surface-muted disabled:opacity-60"
            >
              {previewing ? "Previewing…" : "Preview backfill"}
            </button>
            <button
              type="button"
              onClick={() => void runRestore()}
              disabled={restoring || previewing}
              className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {restoring ? "Restoring…" : "Restore streak"}
            </button>
          </div>

          {preview ? (
            <div className="rounded-md border border-border/70 bg-surface-muted/40 px-3 py-3 text-sm text-text-secondary">
              <p>
                {preview.before.current_days}d → {preview.target_days}d after restore
              </p>
              {preview.backfill_count > 0 ? (
                <p className="mt-1">
                  Backfill {preview.backfill_count} day
                  {preview.backfill_count === 1 ? "" : "s"}:{" "}
                  {preview.days_to_backfill.join(", ")}
                </p>
              ) : (
                <p className="mt-1">No missing days — streak already meets this target.</p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-sm text-red-500">{error}</p> : null}
      {success ? <p className="mt-3 text-sm text-emerald-600">{success}</p> : null}
    </section>
  );
}
