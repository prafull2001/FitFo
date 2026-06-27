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
  SyncRun,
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

function StatCard({
  label,
  value,
  live,
}: {
  label: string;
  value: number | string;
  live?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border bg-surface p-4 ${
        live ? "border-primary/50 ring-1 ring-primary/20" : "border-border"
      }`}
    >
      <p className="text-2xl font-bold text-text-primary">{value}</p>
      <p className="mt-1 text-xs uppercase tracking-wide text-text-muted">
        {label}
        {live ? " · live" : ""}
      </p>
    </div>
  );
}

const SYNC_STAGES = [
  { id: "queued", label: "Queued" },
  { id: "scraping", label: "Scraping TikTok" },
  { id: "saving_metadata", label: "Saving videos" },
  { id: "queueing_processing", label: "Queueing processing" },
  { id: "completed", label: "Complete" },
] as const;

function syncStageIndex(stage: string | null | undefined): number {
  if (!stage || stage === "queued") return 0;
  if (stage === "failed") return -1;
  const idx = SYNC_STAGES.findIndex((s) => s.id === stage);
  return idx >= 0 ? idx : 0;
}

function SyncStageStepper({ run }: { run: SyncRun }) {
  const activeIdx = syncStageIndex(run.current_stage);
  const failed = run.status === "failed" || run.current_stage === "failed";

  return (
    <ol className="mt-4 flex flex-wrap gap-2 sm:gap-0">
      {SYNC_STAGES.map((stage, idx) => {
        const done = !failed && activeIdx > idx;
        const active = !failed && activeIdx === idx;
        return (
          <li
            key={stage.id}
            className="flex min-w-[7rem] flex-1 flex-col items-start sm:items-center"
          >
            <div className="flex w-full items-center">
              {idx > 0 && (
                <span
                  className={`hidden h-0.5 flex-1 sm:block ${
                    done ? "bg-primary" : "bg-border"
                  }`}
                />
              )}
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  failed && active
                    ? "bg-red-600 text-white"
                    : active
                      ? "bg-primary text-white animate-pulse"
                      : done
                        ? "bg-primary/80 text-white"
                        : "bg-surface-muted text-text-muted"
                }`}
              >
                {done ? "✓" : idx + 1}
              </span>
              {idx < SYNC_STAGES.length - 1 && (
                <span
                  className={`hidden h-0.5 flex-1 sm:block ${
                    done ? "bg-primary" : "bg-border"
                  }`}
                />
              )}
            </div>
            <span
              className={`mt-1.5 text-xs ${
                active
                  ? "font-medium text-primary"
                  : done
                    ? "text-text-secondary"
                    : "text-text-muted"
              }`}
            >
              {stage.label}
            </span>
          </li>
        );
      })}
    </ol>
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
  const [activeSyncRunId, setActiveSyncRunId] = useState<string | null>(null);
  const [liveSyncRun, setLiveSyncRun] = useState<SyncRun | null>(null);
  const [lastPollAt, setLastPollAt] = useState<number | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const errMsg = (exc: unknown) =>
    exc instanceof PipelineApiError ? exc.message : String(exc);

  const refreshQuiet = useCallback(async () => {
    if (!creatorId) return;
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
    }
  }, [creatorId, editingHandle]);

  const refresh = useCallback(async () => {
    if (!creatorId) return;
    setLoading(true);
    setError(null);
    try {
      await refreshQuiet();
    } finally {
      setLoading(false);
    }
  }, [creatorId, refreshQuiet]);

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

  const processingCount = summary?.processing ?? 0;
  const newVideoCount = summary?.new_videos ?? 0;

  // Poll while sync is active or videos are mid-pipeline. Uses stable deps so
  // we don't restart the interval on every items/summary update.
  useEffect(() => {
    if (!ADMIN_ENABLED || !creatorId) return;

    const hasWork = () => {
      const s = summaryRef.current;
      const list = itemsRef.current;
      const anyProcessing =
        list.some(
          (i) =>
            PROCESSING_STAGES.includes(i.current_stage) ||
            i.current_stage === "discovered",
        ) || (s?.processing ?? 0) > 0 || (s?.new_videos ?? 0) > 0;
      return anyProcessing || syncing || activeSyncRunId != null;
    };

    if (!hasWork()) return;

    let cancelled = false;

    const tick = async () => {
      if (cancelled) return;
      setLastPollAt(Date.now());

      if (activeSyncRunId) {
        try {
          const { sync_run } = await getSyncRun(activeSyncRunId);
          if (!cancelled) setLiveSyncRun(sync_run);
          if (
            sync_run.status === "completed" ||
            sync_run.status === "failed"
          ) {
            setActiveSyncRunId(null);
            setSyncing(false);
            if (sync_run.status === "failed" && sync_run.error_message) {
              setError(sync_run.error_message);
            }
          }
        } catch {
          /* keep polling */
        }
      }

      await refreshQuiet();
      if (tabRef.current === "generated") {
        try {
          const res = await listGeneratedContent(creatorId);
          if (!cancelled) setGenerated(res.items);
        } catch (exc) {
          if (!cancelled) setError(errMsg(exc));
        }
      }
    };

    void tick();
    const intervalMs = activeSyncRunId || syncing ? 1500 : 3000;
    const timer = setInterval(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [creatorId, activeSyncRunId, syncing, processingCount, newVideoCount, refreshQuiet]);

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
    setLiveSyncRun(null);
    try {
      const { sync_run_id } = await syncTikTok(creatorId, mode, limit);
      setActiveSyncRunId(sync_run_id);
      try {
        const { sync_run } = await getSyncRun(sync_run_id);
        setLiveSyncRun(sync_run);
      } catch {
        /* poll will pick it up */
      }
      await refreshQuiet();
    } catch (exc) {
      setSyncing(false);
      setActiveSyncRunId(null);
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
  const run =
    liveSyncRun ??
    (activeSyncRunId && summary?.last_sync_run?.id === activeSyncRunId
      ? summary.last_sync_run
      : null) ??
    summary?.last_sync_run ??
    null;
  const syncLive =
    syncing ||
    activeSyncRunId != null ||
    run?.status === "running" ||
    run?.status === "queued";
  const creatorName =
    summary?.creator.display_name ||
    (summary?.creator.handle ? `@${summary.creator.handle}` : "Creator");

  const displayVideosFound = Math.max(
    summary?.videos_found ?? 0,
    run?.items_found ?? 0,
  );
  const displayNew = Math.max(
    summary?.new_videos ?? 0,
    run?.items_created ?? 0,
  );
  const displayProcessing = summary?.processing ?? 0;
  const displayFailed = Math.max(
    summary?.failed ?? 0,
    run?.items_failed ?? 0,
  );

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
        <StatCard
          label="Videos found"
          value={displayVideosFound}
          live={syncLive && displayVideosFound > 0}
        />
        <StatCard
          label="New"
          value={displayNew}
          live={syncLive && displayNew > 0}
        />
        <StatCard
          label="Processing"
          value={displayProcessing}
          live={displayProcessing > 0}
        />
        <StatCard
          label="Failed"
          value={displayFailed}
          live={syncLive && displayFailed > 0}
        />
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
      {syncing && !run && (
        <section className="mb-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <p className="font-medium text-text-primary">Starting sync…</p>
          <p className="mt-1 text-xs text-text-muted">Connecting to worker</p>
        </section>
      )}
      {syncLive && run && (
        <section className="mb-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-text-primary">
              Sync {run.status}
              {run.current_stage ? ` · ${run.current_stage.replace(/_/g, " ")}` : ""}
            </p>
            {lastPollAt && (
              <span className="text-xs text-text-muted">
                Updated {new Date(lastPollAt).toLocaleTimeString()}
              </span>
            )}
          </div>
          <p className="mt-1 text-text-secondary">
            Found: {run.items_found} · New: {run.items_created} · Updated:{" "}
            {run.items_updated} · Failed: {run.items_failed}
          </p>
          {run.status === "queued" && !run.current_stage && (
            <p className="mt-2 text-xs text-amber-300/90">
              Waiting for a Celery worker. By default the API runs sync inline
              (no worker needed) — if this stays here, restart the API and sync
              again, or start{" "}
              <code className="rounded bg-surface-muted px-1">
                celery -A app.celery_app worker -Q imports
              </code>{" "}
              when <code className="rounded bg-surface-muted px-1">PIPELINE_USE_CELERY=1</code>.
            </p>
          )}
          <SyncStageStepper run={run} />
        </section>
      )}

      {/* Per-video activity while processing */}
      {items.some(
        (i) =>
          PROCESSING_STAGES.includes(i.current_stage) ||
          i.current_stage === "discovered",
      ) && (
        <section className="mb-6 rounded-2xl border border-border bg-surface p-4">
          <p className="text-sm font-medium text-text-primary">
            Video pipeline ({items.filter((i) => PROCESSING_STAGES.includes(i.current_stage)).length}{" "}
            processing)
          </p>
          <ul className="mt-3 space-y-2">
            {items
              .filter(
                (i) =>
                  PROCESSING_STAGES.includes(i.current_stage) ||
                  i.current_stage === "discovered",
              )
              .slice(0, 8)
              .map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 text-xs"
                >
                  <span className="truncate text-text-secondary">
                    {item.caption?.slice(0, 60) || item.external_id}
                  </span>
                  <span className="shrink-0 rounded bg-primary/15 px-2 py-0.5 text-primary">
                    {item.current_stage.replace(/_/g, " ")}
                  </span>
                </li>
              ))}
          </ul>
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
        <VideoTable
          items={items}
          highlightActive={syncLive || displayProcessing > 0}
          onRetry={(id) => reprocessContentItem(id).then(refresh)}
        />
      ) : (
        <GeneratedList items={generated} />
      )}
    </main>
  );
}

function VideoTable({
  items,
  highlightActive,
  onRetry,
}: {
  items: ContentItem[];
  highlightActive?: boolean;
  onRetry: (id: string) => void;
}) {
  const sorted = highlightActive
    ? [...items].sort((a, b) => {
        const rank = (i: ContentItem) => {
          if (PROCESSING_STAGES.includes(i.current_stage)) return 0;
          if (i.current_stage === "discovered") return 1;
          if (i.current_stage === "needs_review") return 2;
          if (i.status === "failed" || i.current_stage === "failed") return 4;
          return 3;
        };
        return rank(a) - rank(b);
      })
    : items;

  if (sorted.length === 0) {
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
          {sorted.map((item) => {
            const failed =
              item.status === "failed" || item.current_stage === "failed";
            const inFlight =
              PROCESSING_STAGES.includes(item.current_stage) ||
              item.current_stage === "discovered";
            return (
              <tr
                key={item.id}
                className={inFlight ? "bg-primary/5" : undefined}
              >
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
