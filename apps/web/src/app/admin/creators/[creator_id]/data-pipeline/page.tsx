"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CreatorWorkspacePanel } from "@/components/admin/CreatorWorkspacePanel";
import { Creator, LibraryApiError, listCreators } from "@/lib/library";
import {
  ContentItem,
  GeneratedContent,
  PipelineApiError,
  PipelinePlatform,
  PipelineSummary,
  PROCESSING_STAGES,
  SyncMode,
  SyncRun,
  addPipelineSource,
  getPipeline,
  getSyncRun,
  listContentItems,
  listGeneratedContent,
  reprocessContentItem,
  syncCreatorSource,
} from "@/lib/pipeline";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

type Tab = "videos" | "generated";

const PIPELINE_PLATFORMS: {
  id: PipelinePlatform;
  label: string;
  placeholder: string;
}[] = [
  { id: "tiktok", label: "TikTok", placeholder: "@jessefitness" },
  { id: "instagram", label: "Instagram", placeholder: "@cristianlagerfitness" },
];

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
  tone = "default",
}: {
  label: string;
  value: number | string;
  live?: boolean;
  tone?: "default" | "warn" | "success";
}) {
  const toneClass =
    tone === "warn"
      ? "border-red-800/40 bg-red-950/10"
      : tone === "success"
        ? "border-emerald-800/40 bg-emerald-950/10"
        : "border-border bg-surface-muted/40";

  return (
    <div
      className={`rounded-xl border p-3 ${toneClass} ${
        live ? "ring-1 ring-primary/30" : ""
      }`}
    >
      <p className="text-xl font-bold tabular-nums text-text-primary">{value}</p>
      <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-text-muted">
        {label}
        {live ? " · live" : ""}
      </p>
    </div>
  );
}

const SYNC_STAGES = [
  { id: "queued", label: "Queued" },
  { id: "scraping", label: "Scraping profile" },
  { id: "saving_metadata", label: "Saving posts" },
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
  const [creator, setCreator] = useState<Creator | null>(null);
  const [items, setItems] = useState<ContentItem[]>([]);
  const [generated, setGenerated] = useState<GeneratedContent[]>([]);
  const [tab, setTab] = useState<Tab>("videos");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [activePlatform, setActivePlatform] = useState<PipelinePlatform>("tiktok");
  const [handleInputs, setHandleInputs] = useState<Record<PipelinePlatform, string>>({
    tiktok: "",
    instagram: "",
  });
  const [editingPlatform, setEditingPlatform] = useState<PipelinePlatform | null>(null);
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

  const refreshCreator = useCallback(async () => {
    if (!creatorId) return;
    try {
      const result = await listCreators();
      setCreator(result.items.find((c) => c.id === creatorId) ?? null);
    } catch (exc) {
      if (exc instanceof LibraryApiError) setError(exc.message);
    }
  }, [creatorId]);

  const refreshQuiet = useCallback(async () => {
    if (!creatorId) return;
    try {
      const [pipeline, contentItems] = await Promise.all([
        getPipeline(creatorId),
        listContentItems(creatorId),
      ]);
      setSummary(pipeline);
      setItems(contentItems.items);
      if (!editingPlatform) {
        setHandleInputs({
          tiktok:
            pipeline.sources?.tiktok?.source_value ??
            pipeline.source?.source_value ??
            "",
          instagram: pipeline.sources?.instagram?.source_value ?? "",
        });
      }
    } catch (exc) {
      setError(errMsg(exc));
    }
  }, [creatorId, editingPlatform]);

  const refresh = useCallback(async () => {
    if (!creatorId) return;
    setLoading(true);
    setError(null);
    try {
      await Promise.all([refreshQuiet(), refreshCreator()]);
    } finally {
      setLoading(false);
    }
  }, [creatorId, refreshQuiet, refreshCreator]);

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
    if (!ADMIN_ENABLED || !creatorId) return;
    void refreshCreator();
  }, [creatorId, refreshCreator]);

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

  const activeSource =
    summary?.sources?.[activePlatform] ??
    (activePlatform === "tiktok" ? summary?.source : null) ??
    null;
  const handleInput = handleInputs[activePlatform];

  const saveHandle = async () => {
    if (!creatorId || !handleInput.trim() || savingHandle) return;
    setSavingHandle(true);
    setError(null);
    try {
      await addPipelineSource(creatorId, activePlatform, handleInput.trim());
      setEditingPlatform(null);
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
      const { sync_run_id } = await syncCreatorSource(
        creatorId,
        activePlatform,
        mode,
        limit,
      );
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

  const hasSource = Boolean(activeSource);
  const platformItems = items.filter((item) => item.platform === activePlatform);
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

  const displayVideosFound = platformItems.length;
  const displayNew = platformItems.filter((i) => i.current_stage === "discovered").length;
  const displayProcessing = platformItems.filter((i) =>
    PROCESSING_STAGES.includes(i.current_stage),
  ).length;
  const displayFailed = platformItems.filter(
    (i) => i.status === "failed" || i.current_stage === "failed",
  ).length;
  const displayNeedsReview = platformItems.filter(
    (i) => i.current_stage === "needs_review" || i.status === "needs_review",
  ).length;

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <nav className="mb-4 text-sm">
        <Link href="/admin/creators" className="text-text-muted hover:text-text-primary">
          ← All creators
        </Link>
      </nav>

      {error && (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {creator ? (
        <div className="mb-6">
          <CreatorWorkspacePanel
            creator={creator}
            onUpdated={() => void refreshCreator()}
          />
        </div>
      ) : null}

      {/* Pipeline workspace — handle, stats, and sync actions in one card */}
      <section className="mb-6 rounded-2xl border border-border bg-surface p-5">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-text-primary">
              Data pipeline
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              {PIPELINE_PLATFORMS.find((p) => p.id === activePlatform)?.label} source:{" "}
              <span className="font-medium text-text-primary">
                {activeSource?.source_value || "Not set"}
              </span>
              {" · "}
              Last sync: {fmtTime(activeSource?.last_synced_at)}
              {run?.status && run.platform === activePlatform ? (
                <>
                  {" · "}
                  Status:{" "}
                  <span className="font-medium text-text-primary">{run.status}</span>
                </>
              ) : null}
            </p>
          </div>
          <button
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>

        <div className="mb-5 border-t border-border-soft pt-5">
          <div className="mb-4 flex flex-wrap gap-2">
            {PIPELINE_PLATFORMS.map((platform) => {
              const configured = Boolean(summary?.sources?.[platform.id]?.source_value);
              return (
                <button
                  key={platform.id}
                  type="button"
                  onClick={() => setActivePlatform(platform.id)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    activePlatform === platform.id
                      ? "bg-primary text-white"
                      : "border border-border bg-surface-muted text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {platform.label}
                  {configured ? (
                    <span className="ml-1.5 text-xs opacity-80">· set</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
            {PIPELINE_PLATFORMS.find((p) => p.id === activePlatform)?.label} source
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
              Handle
              <input
                className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright disabled:opacity-60"
                value={handleInput}
                onChange={(e) => {
                  setHandleInputs((prev) => ({
                    ...prev,
                    [activePlatform]: e.target.value,
                  }));
                  setEditingPlatform(activePlatform);
                }}
                placeholder={
                  PIPELINE_PLATFORMS.find((p) => p.id === activePlatform)?.placeholder
                }
                disabled={savingHandle}
              />
            </label>
            <button
              onClick={saveHandle}
              disabled={savingHandle || !handleInput.trim()}
              className="cta-lift rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingHandle ? "Saving…" : hasSource ? "Update handle" : "Add handle"}
            </button>
          </div>
        </div>

        <div className="mb-5 border-t border-border-soft pt-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Pipeline stats
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard
              label="Videos found"
              value={displayVideosFound}
              live={syncLive && displayVideosFound > 0}
            />
            <StatCard label="New" value={displayNew} live={syncLive && displayNew > 0} />
            <StatCard
              label="Processing"
              value={displayProcessing}
              live={displayProcessing > 0}
            />
            <StatCard
              label="Failed"
              value={displayFailed}
              live={syncLive && displayFailed > 0}
              tone={displayFailed > 0 ? "warn" : "default"}
            />
            <StatCard label="Needs review" value={displayNeedsReview} />
            <StatCard
              label="Generated"
              value={summary?.generated_content ?? 0}
              tone={(summary?.generated_content ?? 0) > 0 ? "success" : "default"}
            />
          </div>
        </div>

        <div className="border-t border-border-soft pt-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Sync &amp; processing
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runSync("recent", 30)}
              disabled={!hasSource || syncing}
              className="cta-lift rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
            >
              {syncing ? "Syncing…" : "Sync recent 30"}
            </button>
            <button
              onClick={() => runSync("backfill", 200)}
              disabled={!hasSource || syncing}
              className="rounded-lg border border-border bg-surface-muted px-4 py-2 text-sm text-text-primary hover:border-text-muted disabled:opacity-50"
            >
              Backfill 200
            </button>
            <button
              onClick={retryFailed}
              disabled={(summary?.failed ?? 0) === 0}
              className="rounded-lg border border-amber-800/50 bg-amber-950/20 px-4 py-2 text-sm text-amber-200 hover:bg-amber-950/40 disabled:opacity-50"
            >
              Retry failed
            </button>
          </div>
          {!hasSource ? (
            <p className="mt-2 text-xs text-text-muted">
              Add a{" "}
              {PIPELINE_PLATFORMS.find((p) => p.id === activePlatform)?.label} handle above
              before running a sync.
            </p>
          ) : null}
        </div>
      </section>

      {/* Live sync panel */}
      {syncing && !run && (
        <section className="mb-6 rounded-2xl border border-primary/40 bg-primary/5 p-4 text-sm">
          <p className="font-medium text-text-primary">Starting sync…</p>
          <p className="mt-1 text-xs text-text-muted">Connecting to worker</p>
        </section>
      )}
      {syncLive && run && run.platform === activePlatform && (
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
          Videos ({platformItems.length})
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
          items={platformItems}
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
        No posts yet. Add a handle and run a sync.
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
