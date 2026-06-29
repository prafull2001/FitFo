"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { CreatorWorkspacePanel } from "@/components/admin/CreatorWorkspacePanel";
import { Creator, LibraryApiError, listCreators } from "@/lib/library";
import {
  PipelineApiError,
  PipelineSummary,
  getPipeline,
  getSyncRun,
} from "@/lib/pipeline";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

function handleFromSocialUrl(url?: string | null): string {
  if (!url?.trim()) return "";
  const trimmed = url.trim();
  const at = trimmed.match(/@([A-Za-z0-9._]+)/);
  if (at) return at[1].toLowerCase();
  return trimmed.replace(/\/+$/, "").split("/").pop()?.replace(/^@/, "").toLowerCase() ?? "";
}

export default function DataPipelinePage() {
  const params = useParams<{ creator_id: string }>();
  const creatorId = params?.creator_id;

  const [creator, setCreator] = useState<Creator | null>(null);
  const [summary, setSummary] = useState<PipelineSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncHint, setSyncHint] = useState<string | null>(null);
  const [activeSyncRunId, setActiveSyncRunId] = useState<string | null>(null);

  const summaryRef = useRef(summary);
  summaryRef.current = summary;

  const refresh = useCallback(async () => {
    if (!creatorId) return;
    setLoading(true);
    setError(null);
    try {
      const [creatorsResult, pipeline] = await Promise.all([
        listCreators(),
        getPipeline(creatorId),
      ]);
      setCreator(creatorsResult.items.find((c) => c.id === creatorId) ?? null);
      setSummary(pipeline);

      const run = pipeline.last_sync_run;
      if (run && (run.status === "running" || run.status === "queued")) {
        setActiveSyncRunId(run.id);
        setSyncing(true);
        setSyncHint(
          run.items_found != null
            ? `Scraping… ${run.items_found} posts found`
            : "Scraping posts…",
        );
      }
    } catch (exc) {
      setError(exc instanceof LibraryApiError || exc instanceof PipelineApiError ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [creatorId]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

  // Light poll while a sync is in flight.
  useEffect(() => {
    if (!ADMIN_ENABLED || !creatorId || !activeSyncRunId) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const [{ sync_run }, pipeline] = await Promise.all([
          getSyncRun(activeSyncRunId),
          getPipeline(creatorId),
        ]);
        if (cancelled) return;
        setSummary(pipeline);
        if (sync_run.status === "running" || sync_run.status === "queued") {
          setSyncHint(
            sync_run.items_found != null
              ? `Scraping… ${sync_run.items_found} posts found`
              : "Scraping posts…",
          );
          return;
        }
        setActiveSyncRunId(null);
        setSyncing(false);
        if (sync_run.status === "completed") {
          setSyncHint(`Done — ${sync_run.items_created ?? 0} new posts.`);
        } else if (sync_run.error_message) {
          setSyncHint(null);
          setError(sync_run.error_message);
        } else {
          setSyncHint(null);
        }
        const creatorsResult = await listCreators();
        if (!cancelled) {
          setCreator(creatorsResult.items.find((c) => c.id === creatorId) ?? null);
        }
      } catch {
        /* keep polling */
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [creatorId, activeSyncRunId]);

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

  const scrapeTiktokHandle =
    summary?.sources?.tiktok?.source_value ?? summary?.source?.source_value ?? "";
  const scrapeInstagramHandle = summary?.sources?.instagram?.source_value ?? "";
  const tiktokHandle =
    handleFromSocialUrl(creator?.social_links?.tiktok) || creator?.handle || "";
  const instagramHandle =
    summary?.sources?.instagram?.source_value ??
    handleFromSocialUrl(creator?.social_links?.instagram) ??
    "";

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1600px] px-4 py-10 sm:px-6 lg:px-10">
      {loading && !creator ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : null}

      {error ? (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {creator ? (
        <CreatorWorkspacePanel
          creator={creator}
          scrapeTiktokHandle={scrapeTiktokHandle}
          scrapeInstagramHandle={scrapeInstagramHandle}
          tiktokHandle={tiktokHandle}
          instagramHandle={instagramHandle}
          syncing={syncing}
          syncHint={syncHint}
          onUpdated={() => void refresh()}
        />
      ) : !loading ? (
        <p className="text-text-secondary">Creator not found.</p>
      ) : null}
    </main>
  );
}
