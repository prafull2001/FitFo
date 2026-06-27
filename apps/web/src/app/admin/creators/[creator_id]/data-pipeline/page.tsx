"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  ContentItem,
  GeneratedContent,
  PipelineApiError,
  PipelineSummary,
  PROCESSING_STAGES,
  SyncMode,
  addTikTokSource,
  getPipeline,
  getSyncRun,
  listContentItems,
  listGeneratedContent,
  reprocessContentItem,
  syncTikTok,
} from "@/lib/pipeline";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

type Tab = "videos" | "generated";

function fmtCount(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Never" : d.toLocaleString();
}

function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-2xl font-bold text-text-primary">{value}</p>
      <p className="mt-1 text-xs uppercase tracking-wide text-text-muted">
        {label}
      </p>
    </div>
  );
}

export default function DataPipelinePage() {
  const params = useParams<{ creator_id: string }>();
  const creatorId = params?.creator_id;

  const [summary, setSummary] = useState<PipelineSummary | null>(null);
  const [items, setItems] = useState<ContentItem[]>([]);
  const [generated, setGenerated] = useState<GeneratedContent[]>([]);
  const [tab, setTab] = useState<Tab>("videos");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [handleInput, setHandleInput] = useState("");
  const [editingHandle, setEditingHandle] = useState(false);
  const [savingHandle, setSavingHandle] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const activeSyncRef = useRef<string | null>(null);

  const errMsg = (exc: unknown) =>
    exc instanceof PipelineApiError ? exc.message : String(exc);

  const refresh = useCallback(async () => {
    if (!creatorId) return;
    setLoading(true);
    setError(null);
    try {
      const [pipeline, contentItems] = await Promise.all([
        getPipeline(creatorId),
        listContentItems(creatorId),
      ]);
      setSummary(pipeline);
      setItems(contentItems.items);
      if (!editingHandle && pipeline.source) {
        setHandleInput(pipeline.source.source_value);
      }
    } catch (exc) {
      setError(errMsg(exc));
    } finally {
      setLoading(false);
    }
  }, [creatorId, editingHandle]);

  const refreshGenerated = useCallback(async () => {
    if (!creatorId) return;
    try {
      const res = await listGeneratedContent(creatorId);
      setGenerated(res.items);
    } catch (exc) {
      setError(errMsg(exc));
    }
  }, [creatorId]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (tab === "generated") void refreshGenerated();
  }, [tab, refreshGenerated]);

  // Poll while a sync run is active OR while any video is mid-processing — that
  // is what makes the dashboard feel alive.
  useEffect(() => {
    if (!ADMIN_ENABLED || !creatorId) return;
    const anyProcessing =
      items.some((i) => PROCESSING_STAGES.includes(i.current_stage)) ||
      (summary?.processing ?? 0) > 0;
    const runActive = activeSyncRef.current != null;
    if (!anyProcessing && !runActive) return;

    const timer = setInterval(() => {
      void (async () => {
        const runId = activeSyncRef.current;
        if (runId) {
          try {
            const { sync_run } = await getSyncRun(runId);
            if (sync_run.status === "completed" || sync_run.status === "failed") {
              activeSyncRef.current = null;
              setSyncing(false);
              if (sync_run.status === "failed" && sync_run.error_message) {
                setError(sync_run.error_message);
              }
            }
          } catch {
            /* keep polling */
          }
        }
        await refresh();
        if (tab === "generated") await refreshGenerated();
      })();
    }, 3000);
    return () => clearInterval(timer);
  }, [items, summary, creatorId, refresh, refreshGenerated, tab]);

  if (!ADMIN_ENABLED) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-3xl font-bold">Admin disabled</h1>
        <p className="mt-4 text-text-secondary">
          Set{" "}
          <code className="rounded bg-surface-muted px-1">
            NEXT_PUBLIC_CORPUS_ADMIN_ENABLED=1
          </code>{" "}
          to enable this page.
        </p>
      </main>
    );
  }

  const saveHandle = async () => {
    if (!creatorId || !handleInput.trim() || savingHandle) return;
    setSavingHandle(true);
    setError(null);
    try {
      await addTikTokSource(creatorId, handleInput.trim());
      setEditingHandle(false);
      await refresh();
    } catch (exc) {
      setError(errMsg(exc));
    } finally {
      setSavingHandle(false);
    }
  };

  const runSync = async (mode: SyncMode, limit: number) => {
    if (!creatorId || syncing) return;
    setSyncing(true);
    setError(null);
    try {
      const { sync_run_id } = await syncTikTok(creatorId, mode, limit);
      activeSyncRef.current = sync_run_id;
      await refresh();
    } catch (exc) {
      setSyncing(false);
      setError(errMsg(exc));
    }
  };

  const retryFailed = async () => {
    const failed = items.filter(
      (i) => i.status === "failed" || i.current_stage === "failed",
    );
    if (failed.length === 0) return;
    setError(null);
    try {
      await Promise.all(failed.map((i) => reprocessContentItem(i.id)));
      await refresh();
    } catch (exc) {
      setError(errMsg(exc));
    }
  };

  const hasSource = Boolean(summary?.source);
  const run = summary?.last_sync_run ?? null;
  const creatorName =
    summary?.creator.display_name ||
    (summary?.creator.handle ? `@${summary.creator.handle}` : "Creator");

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <nav className="mb-4 text-sm">
        <Link href="/admin/creators" className="text-text-muted hover:text-text-primary">
          ← Creators
        </Link>
      </nav>

      {/* Header */}
      <header className="mb-6">
        <h1 className="font-display text-3xl font-bold">{creatorName}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-text-secondary">
          <span>
            TikTok source:{" "}
            <span className="font-medium text-text-primary">
              {summary?.source?.source_value || "Not set"}
            </span>
          </span>
          <span>
            Sync status:{" "}
            <span className="font-medium text-text-primary">
              {run?.status ?? "—"}
            </span>
          </span>
          <span>Last sync: {fmtTime(summary?.source?.last_synced_at)}</span>
        </div>
      </header>

      {error && (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* TikTok handle editor */}
      <section className="mb-6 rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            TikTok handle
            <input
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright disabled:opacity-60"
              value={handleInput}
              onChange={(e) => {
                setHandleInput(e.target.value);
                setEditingHandle(true);
              }}
              placeholder="@jessefitness"
              disabled={savingHandle}
            />
          </label>
          <button
            onClick={saveHandle}
            disabled={savingHandle || !handleInput.trim()}
            className="cta-lift rounded-lg bg-primary px-4 py-2 font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
          >
            {savingHandle ? "Saving…" : hasSource ? "Update handle" : "Add handle"}
          </button>
        </div>
      </section>

      {/* Stat cards */}
      <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Videos found" value={summary?.videos_found ?? 0} />
        <StatCard label="New" value={summary?.new_videos ?? 0} />
        <StatCard label="Processing" value={summary?.processing ?? 0} />
        <StatCard label="Failed" value={summary?.failed ?? 0} />
        <StatCard label="Needs review" value={summary?.needs_review ?? 0} />
        <StatCard label="Generated" value={summary?.generated_content ?? 0} />
      </section>

      {/* Action buttons */}
      <section className="mb-6 flex flex-wrap gap-2">
        <button
          onClick={() => runSync("recent", 30)}
          disabled={!hasSource || syncing}
          className="cta-lift rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
        >
          {syncing ? "Syncing…" : "Sync Recent 30"}
        </button>
        <button
          onClick={() => runSync("backfill", 200)}
          disabled={!hasSource || syncing}
          className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          Backfill 200
        </button>
        <button
          onClick={retryFailed}
          disabled={(summary?.failed ?? 0) === 0}
          className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          Retry Failed
        </button>
        <button
          onClick={() => refresh()}
          disabled={loading}
          className="ml-auto rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </section>

      {/* Live sync panel */}
      {run && (run.status === "running" || run.status === "queued" || syncing) && (
        <section className="mb-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <p className="font-medium text-text-primary">
            Sync {run.status} · stage: {run.current_stage ?? "queued"}
          </p>
          <p className="mt-1 text-text-secondary">
            Found: {run.items_found} · New: {run.items_created} · Updated:{" "}
            {run.items_updated} · Failed: {run.items_failed}
          </p>
        </section>
      )}

      {/* Tabs */}
      <section className="mb-3 flex gap-4 border-b border-border text-sm">
        <button
          onClick={() => setTab("videos")}
          className={`-mb-px border-b-2 px-1 pb-2 ${
            tab === "videos"
              ? "border-primary font-medium text-text-primary"
              : "border-transparent text-text-muted hover:text-text-primary"
          }`}
        >
          Videos ({items.length})
        </button>
        <button
          onClick={() => setTab("generated")}
          className={`-mb-px border-b-2 px-1 pb-2 ${
            tab === "generated"
              ? "border-primary font-medium text-text-primary"
              : "border-transparent text-text-muted hover:text-text-primary"
          }`}
        >
          Generated content
        </button>
      </section>

      {tab === "videos" ? (
        <VideoTable items={items} onRetry={(id) => reprocessContentItem(id).then(refresh)} />
      ) : (
        <GeneratedList items={generated} />
      )}
    </main>
  );
}

function VideoTable({
  items,
  onRetry,
}: {
  items: ContentItem[];
  onRetry: (id: string) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
        No videos yet. Add a handle and run a sync.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-surface-muted text-left text-xs uppercase tracking-wide text-text-muted">
          <tr>
            <th className="px-3 py-2">Thumbnail</th>
            <th className="px-3 py-2">Caption</th>
            <th className="px-3 py-2">Views</th>
            <th className="px-3 py-2">Stage</th>
            <th className="px-3 py-2">Generated</th>
            <th className="px-3 py-2">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border bg-surface">
          {items.map((item) => {
            const failed =
              item.status === "failed" || item.current_stage === "failed";
            return (
              <tr key={item.id}>
                <td className="px-3 py-2">
                  {item.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.thumbnail_url}
                      alt=""
                      className="h-14 w-10 rounded bg-surface-muted object-cover"
                    />
                  ) : (
                    <div className="h-14 w-10 rounded bg-surface-muted" />
                  )}
                </td>
                <td className="max-w-xs truncate px-3 py-2 text-text-primary">
                  {item.caption || "—"}
                </td>
                <td className="px-3 py-2 text-text-secondary">
                  {fmtCount(item.view_count)}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${
                      failed
                        ? "bg-red-950/40 text-red-300"
                        : item.current_stage === "needs_review"
                          ? "bg-emerald-950/40 text-emerald-300"
                          : "bg-surface-muted text-text-secondary"
                    }`}
                  >
                    {item.current_stage}
                  </span>
                </td>
                <td className="px-3 py-2 text-text-secondary">
                  {item.generated_count
                    ? `${item.generated_count} draft${item.generated_count === 1 ? "" : "s"}`
                    : "—"}
                </td>
                <td className="px-3 py-2">
                  {failed ? (
                    <button
                      onClick={() => onRetry(item.id)}
                      className="rounded border border-border px-2 py-1 text-xs text-text-secondary hover:text-text-primary"
                    >
                      Retry
                    </button>
                  ) : (
                    <Link
                      href={item.url || "#"}
                      target={item.url ? "_blank" : undefined}
                      className="text-xs text-primary hover:underline"
                    >
                      View
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function GeneratedList({ items }: { items: GeneratedContent[] }) {
  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
        Nothing generated yet. Process some videos to fill the review queue.
      </div>
    );
  }
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {items.map((g) => (
        <li key={g.id} className="rounded-2xl border border-border bg-surface p-4">
          <div className="mb-1 flex items-center gap-2">
            <span className="rounded bg-surface-muted px-2 py-0.5 text-xs text-text-secondary">
              {g.kind.replace(/_/g, " ")}
            </span>
            <span className="text-xs text-text-muted">{g.status}</span>
          </div>
          {g.title && (
            <p className="font-medium text-text-primary">{g.title}</p>
          )}
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs text-text-secondary">
            {JSON.stringify(g.body, null, 2)}
          </pre>
        </li>
      ))}
    </ul>
  );
}
