"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";

import {
  CHUNK_TYPES,
  ChunkType,
  CoachCreator,
  ContentChunk,
  CorpusApiError,
  GOALS,
  MUSCLE_GROUPS,
  bulkReviewChunks,
  ingestCreatorById,
  listChunks,
  listCoachCreators,
  reviewChunk,
} from "@/lib/corpus";
import { ChunkCreatorHeader } from "@/components/admin/ChunkCreatorHeader";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

type StatusFilter = "pending" | "needs_review" | "approved" | "rejected";
type IngestPlatform = "tiktok" | "instagram";

const INGEST_PLATFORMS: { id: IngestPlatform; label: string }[] = [
  { id: "tiktok", label: "TikTok" },
  { id: "instagram", label: "Instagram" },
];

type Edits = {
  chunk_text: string;
  chunk_type: ChunkType | "";
  exercise: string;
  muscle_group: string[];
  equipment: string;
  goal: string[];
};

function chunkToEdits(chunk: ContentChunk): Edits {
  return {
    chunk_text: chunk.chunk_text,
    chunk_type: (chunk.chunk_type ?? "") as Edits["chunk_type"],
    exercise: chunk.exercise.join(", "),
    muscle_group: [...chunk.muscle_group],
    equipment: chunk.equipment.join(", "),
    goal: [...chunk.goal],
  };
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
}

function chipClass(active: boolean): string {
  return [
    "rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer select-none",
    active
      ? "bg-primary-soft text-primary-soft-text border border-primary-bright/40"
      : "bg-surface-muted text-text-secondary border border-border hover:border-border-soft",
  ].join(" ");
}

export default function AdminReviewPage() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("pending");
  const [chunks, setChunks] = useState<ContentChunk[]>([]);
  const [editsById, setEditsById] = useState<Record<string, Edits>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionPendingId, setActionPendingId] = useState<string | null>(null);
  const [bulkRunning, setBulkRunning] = useState<"approve" | "reject" | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState<"approve" | "reject" | null>(null);

  // Ingest panel — coach-first
  const [coaches, setCoaches] = useState<CoachCreator[]>([]);
  const [coachesLoading, setCoachesLoading] = useState(false);
  const [selectedCreatorId, setSelectedCreatorId] = useState("");
  const [ingestPlatform, setIngestPlatform] = useState<IngestPlatform>("tiktok");
  const [ingestHandles, setIngestHandles] = useState<Record<IngestPlatform, string>>({
    tiktok: "",
    instagram: "",
  });
  const [ingestLimit, setIngestLimit] = useState(50);
  const [ingestRunning, setIngestRunning] = useState(false);
  const [ingestSummary, setIngestSummary] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);

  const loadCoaches = useCallback(async () => {
    setCoachesLoading(true);
    try {
      const result = await listCoachCreators();
      setCoaches(result.items);
    } catch (exc) {
      setIngestError(exc instanceof CorpusApiError ? exc.message : String(exc));
    } finally {
      setCoachesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void loadCoaches();
  }, [loadCoaches]);

  const selectedCoach = useMemo(
    () => coaches.find((c) => c.creator_id === selectedCreatorId) ?? null,
    [coaches, selectedCreatorId],
  );

  // When the picked coach changes, default handle fields from their stored links.
  useEffect(() => {
    setIngestHandles({
      tiktok: selectedCoach?.tiktok_handle ?? "",
      instagram: selectedCoach?.instagram_handle ?? selectedCoach?.fitfo_handle ?? "",
    });
  }, [selectedCoach]);

  const ingestHandle = ingestHandles[ingestPlatform];
  const ingestPlatformLabel =
    INGEST_PLATFORMS.find((p) => p.id === ingestPlatform)?.label ?? "TikTok";

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listChunks([statusFilter], 50, 0);
      setChunks(result.items);
      const edits: Record<string, Edits> = {};
      for (const chunk of result.items) edits[chunk.id] = chunkToEdits(chunk);
      setEditsById(edits);
    } catch (exc) {
      setError(exc instanceof CorpusApiError ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

  const counts = useMemo(() => ({ visible: chunks.length }), [chunks]);

  if (!ADMIN_ENABLED) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-3xl font-bold">Admin disabled</h1>
        <p className="mt-4 text-text-secondary">
          Set <code className="rounded bg-surface-muted px-1">NEXT_PUBLIC_CORPUS_ADMIN_ENABLED=1</code>{" "}
          in <code className="rounded bg-surface-muted px-1">apps/web/.env</code> to enable this
          page.
        </p>
      </main>
    );
  }

  const handleEdit = (chunkId: string, patch: Partial<Edits>) => {
    setEditsById((prev) => ({
      ...prev,
      [chunkId]: { ...prev[chunkId], ...patch },
    }));
  };

  const toggleArrayValue = (
    chunkId: string,
    field: "muscle_group" | "goal",
    value: string,
  ) => {
    setEditsById((prev) => {
      const existing = prev[chunkId];
      if (!existing) return prev;
      const current = existing[field];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      return { ...prev, [chunkId]: { ...existing, [field]: next } };
    });
  };

  const submitReview = async (
    chunk: ContentChunk,
    action: "approve" | "reject" | "needs_review",
  ) => {
    const edits = editsById[chunk.id];
    if (!edits) return;
    setActionPendingId(chunk.id);
    setError(null);
    try {
      await reviewChunk(chunk.id, {
        action,
        chunk_text: edits.chunk_text.trim(),
        chunk_type: edits.chunk_type === "" ? null : edits.chunk_type,
        exercise: splitCsv(edits.exercise),
        muscle_group: edits.muscle_group,
        equipment: splitCsv(edits.equipment),
        goal: edits.goal,
      });
      setChunks((prev) => prev.filter((c) => c.id !== chunk.id));
    } catch (exc) {
      setError(exc instanceof CorpusApiError ? exc.message : String(exc));
    } finally {
      setActionPendingId(null);
    }
  };

  const runBulk = async (action: "approve" | "reject") => {
    if (chunks.length === 0 || bulkRunning) return;
    setBulkRunning(action);
    setBulkConfirm(null);
    setError(null);
    try {
      const ids = chunks.map((c) => c.id);
      const result = await bulkReviewChunks({ action, ids });
      setChunks([]);
      setEditsById({});
      setError(null);
      console.info(`bulk ${action}: ${result.updated} updated`);
    } catch (exc) {
      setError(exc instanceof CorpusApiError ? exc.message : String(exc));
    } finally {
      setBulkRunning(null);
    }
  };

  const triggerIngest = async () => {
    if (!selectedCreatorId) {
      setIngestError("Pick a coach first.");
      return;
    }
    if (!ingestHandle.trim()) {
      setIngestError(`Set the coach's ${ingestPlatformLabel} handle.`);
      return;
    }
    setIngestRunning(true);
    setIngestSummary(null);
    setIngestError(null);
    try {
      const handle = ingestHandle.trim();
      const result = await ingestCreatorById(selectedCreatorId, {
        platform: ingestPlatform,
        tiktok_handle: ingestPlatform === "tiktok" ? handle : undefined,
        instagram_handle: ingestPlatform === "instagram" ? handle : undefined,
        results_per_page: ingestLimit,
        run_full_pipeline: true,
      });
      if (result.status === "running") {
        setIngestSummary("Corpus build started in the background. Refresh in a minute.");
      } else {
        setIngestSummary(
          `discovered ${result.discovered} · new ${result.new_sources} · transcribed ${
            result.transcribed ?? 0
          } · chunks +${result.chunks_inserted ?? 0} · tagged ${
            result.chunks_tagged ?? 0
          } · embedded ${result.chunks_embedded ?? 0}`,
        );
      }
      await Promise.all([refresh(), loadCoaches()]);
    } catch (exc) {
      setIngestError(exc instanceof CorpusApiError ? exc.message : String(exc));
    } finally {
      setIngestRunning(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col px-4 py-6 sm:px-6 lg:px-10">
      <header className="shrink-0 mb-6 border-b border-border-soft pb-5">
        <h1 className="font-display text-3xl font-bold">Corpus review</h1>
      </header>

      <section className="shrink-0 mb-6 rounded-2xl border border-border bg-surface p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">Build knowledge base</h2>
          <button
            onClick={() => void loadCoaches()}
            disabled={coachesLoading}
            className="rounded-lg border border-border px-2.5 py-1 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {coachesLoading ? "Loading…" : "Reload coaches"}
          </button>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            Coach
            <select
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={selectedCreatorId}
              onChange={(e) => setSelectedCreatorId(e.target.value)}
              disabled={ingestRunning || coachesLoading}
            >
              <option value="">
                {coaches.length ? "Select a coach…" : "No coach-linked creators"}
              </option>
              {coaches.map((c) => (
                <option key={c.creator_id} value={c.creator_id}>
                  {(c.coach_name || c.display_name || c.fitfo_handle || c.creator_id) +
                    ` · ${c.approved_chunks}/${c.chunks} chunks · ${c.sources} videos`}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            <span>Platform</span>
            <div className="flex rounded-lg border border-border bg-surface-muted p-0.5">
              {INGEST_PLATFORMS.map((platform) => {
                const selected = ingestPlatform === platform.id;
                return (
                  <button
                    key={platform.id}
                    type="button"
                    onClick={() => setIngestPlatform(platform.id)}
                    disabled={ingestRunning || !selectedCreatorId}
                    className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${
                      selected
                        ? "bg-primary text-white shadow-sm"
                        : "text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {platform.label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            {ingestPlatformLabel} handle
            <input
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={ingestHandle}
              onChange={(e) =>
                setIngestHandles((prev) => ({
                  ...prev,
                  [ingestPlatform]: e.target.value,
                }))
              }
              placeholder={
                ingestPlatform === "tiktok" ? "jacoboestreichercoaching" : "cristianlagerfit"
              }
              disabled={ingestRunning || !selectedCreatorId}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-text-secondary sm:w-32">
            Videos
            <input
              type="number"
              min={1}
              max={1000}
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={ingestLimit}
              onChange={(e) => setIngestLimit(Number(e.target.value) || 50)}
              disabled={ingestRunning}
            />
          </label>
          <button
            onClick={triggerIngest}
            disabled={ingestRunning || !selectedCreatorId}
            className="cta-lift rounded-lg bg-primary px-4 py-2 font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ingestRunning ? "Starting…" : "Ingest"}
          </button>
        </div>
        {selectedCoach && (
          <p className="mt-2 text-xs text-text-muted">
            FitFo handle <code>{selectedCoach.fitfo_handle ?? "—"}</code> · the{" "}
            {ingestPlatformLabel} handle above is saved to this coach before scraping.
          </p>
        )}
        {ingestSummary && (
          <p className="mt-3 text-sm text-text-secondary">{ingestSummary}</p>
        )}
        {ingestError && (
          <p className="mt-3 text-sm text-red-400">Error: {ingestError}</p>
        )}
        <p className="mt-3 text-xs text-text-muted">
          Scrape → transcribe → chunk → tag → embed runs in the background and writes
          content_embeddings scoped to the coach. For large crawls, prefer the
          CLI: <code>python -m app.scripts.ingest_creator --creator-id …</code>
        </p>
      </section>

      <section className="mb-4 shrink-0 flex flex-wrap items-center gap-3">
        <span className="text-sm text-text-secondary">Filter:</span>
        {(["pending", "needs_review", "approved", "rejected"] as const).map((status) => (
          <button
            key={status}
            onClick={() => setStatusFilter(status)}
            className={chipClass(statusFilter === status)}
          >
            {status}
          </button>
        ))}
        <button
          onClick={refresh}
          disabled={loading}
          className="ml-auto rounded-lg border border-border px-3 py-1 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
        <span className="text-sm text-text-muted">{counts.visible} chunks</span>
      </section>

      {chunks.length > 0 && (
        <section className="mb-4 shrink-0 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3">
          <span className="text-sm text-text-secondary">
            Bulk action on the {chunks.length} visible chunks:
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            <button
              onClick={() => setBulkConfirm("approve")}
              disabled={bulkRunning !== null}
              className="cta-lift rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-50"
            >
              {bulkRunning === "approve" ? "Approving…" : `Approve all ${chunks.length}`}
            </button>
            <button
              onClick={() => setBulkConfirm("reject")}
              disabled={bulkRunning !== null}
              className="rounded-lg bg-red-700/80 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-50"
            >
              {bulkRunning === "reject" ? "Rejecting…" : `Reject all ${chunks.length}`}
            </button>
          </div>
        </section>
      )}

      {error && (
        <div className="mb-4 shrink-0 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {chunks.length === 0 && !loading && (
          <div className="flex flex-1 items-center justify-center rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
            <p>
              No chunks with status{" "}
              <code className="rounded bg-surface-muted px-1.5 py-0.5 text-text-primary">
                {statusFilter}
              </code>
              .
            </p>
          </div>
        )}

        <ul className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-2">
        {chunks.map((chunk) => {
          const edits = editsById[chunk.id];
          if (!edits) return null;
          const sourceUrl = chunk.content_sources?.original_url;
          const creator = chunk.content_sources?.creator;
          const platform = chunk.content_sources?.platform;
          const isPending = actionPendingId === chunk.id;
          return (
            <li
              key={chunk.id}
              className="rounded-2xl border border-border bg-surface p-5"
            >
              {creator ? (
                <ChunkCreatorHeader creator={creator} platform={platform} />
              ) : null}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                <span>
                  chunk #{chunk.chunk_index} ·{" "}
                  {sourceUrl ? (
                    <a
                      href={sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary-soft-text underline-offset-2 hover:underline"
                    >
                      open source
                    </a>
                  ) : (
                    "no source url"
                  )}
                </span>
                <span>{chunk.id}</span>
              </div>

              <textarea
                className="min-h-[120px] w-full resize-y rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
                value={edits.chunk_text}
                onChange={(e) => handleEdit(chunk.id, { chunk_text: e.target.value })}
                disabled={isPending}
              />

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm text-text-secondary">
                  chunk_type
                  <select
                    className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
                    value={edits.chunk_type}
                    onChange={(e) =>
                      handleEdit(chunk.id, {
                        chunk_type: e.target.value as Edits["chunk_type"],
                      })
                    }
                    disabled={isPending}
                  >
                    <option value="">(none)</option>
                    {CHUNK_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-sm text-text-secondary">
                  exercise (comma-separated)
                  <input
                    className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
                    value={edits.exercise}
                    onChange={(e) => handleEdit(chunk.id, { exercise: e.target.value })}
                    disabled={isPending}
                  />
                </label>

                <label className="flex flex-col gap-1 text-sm text-text-secondary">
                  equipment (comma-separated)
                  <input
                    className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
                    value={edits.equipment}
                    onChange={(e) => handleEdit(chunk.id, { equipment: e.target.value })}
                    disabled={isPending}
                  />
                </label>

                <div className="flex flex-col gap-1 text-sm text-text-secondary">
                  muscle_group
                  <div className="flex flex-wrap gap-2">
                    {MUSCLE_GROUPS.map((mg) => (
                      <button
                        key={mg}
                        type="button"
                        onClick={() => toggleArrayValue(chunk.id, "muscle_group", mg)}
                        className={chipClass(edits.muscle_group.includes(mg))}
                        disabled={isPending}
                      >
                        {mg}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1 text-sm text-text-secondary">
                  goal
                  <div className="flex flex-wrap gap-2">
                    {GOALS.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => toggleArrayValue(chunk.id, "goal", g)}
                        className={chipClass(edits.goal.includes(g))}
                        disabled={isPending}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  onClick={() => submitReview(chunk, "approve")}
                  disabled={isPending}
                  className="cta-lift rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  onClick={() => submitReview(chunk, "needs_review")}
                  disabled={isPending}
                  className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
                >
                  Needs review
                </button>
                <button
                  onClick={() => submitReview(chunk, "reject")}
                  disabled={isPending}
                  className="rounded-lg bg-red-700/80 px-4 py-2 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-50"
                >
                  Reject
                </button>
                {isPending && (
                  <span className="self-center text-sm text-text-muted">working…</span>
                )}
              </div>
            </li>
          );
        })}
        </ul>
      </div>

      {bulkConfirm ? (
        <BulkChunksModal
          action={bulkConfirm}
          count={chunks.length}
          statusFilter={statusFilter}
          submitting={bulkRunning === bulkConfirm}
          onClose={() => {
            if (bulkRunning) return;
            setBulkConfirm(null);
          }}
          onConfirm={() => void runBulk(bulkConfirm)}
        />
      ) : null}
    </main>
  );
}

function BulkChunksModal({
  action,
  count,
  statusFilter,
  submitting,
  onClose,
  onConfirm,
}: {
  action: "approve" | "reject";
  count: number;
  statusFilter: StatusFilter;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const isApprove = action === "approve";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="bulk-chunks-title"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p
              className={`text-xs font-semibold uppercase tracking-[0.14em] ${
                isApprove ? "text-emerald-400" : "text-red-400"
              }`}
            >
              Bulk {isApprove ? "approve" : "reject"}
            </p>
            <h3 id="bulk-chunks-title" className="mt-1 text-lg font-bold text-text-primary">
              {isApprove ? "Approve" : "Reject"} all {count} chunks?
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-border-soft p-1.5 text-text-muted hover:text-text-primary disabled:opacity-50"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-border-soft bg-surface-muted/50 p-4 text-sm text-text-secondary">
          <p>
            This applies to every chunk currently visible with status{" "}
            <span className="font-semibold text-text-primary">{statusFilter}</span>.
          </p>
          {!isApprove ? (
            <p className="mt-2 text-red-300">Rejected chunks won&apos;t be used in the knowledge base.</p>
          ) : null}
        </div>

        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex-1 rounded-xl border border-border-soft px-4 py-2.5 text-sm font-semibold text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow disabled:cursor-not-allowed disabled:opacity-50 ${
              isApprove
                ? "bg-emerald-600 hover:bg-emerald-500"
                : "bg-red-700 hover:bg-red-600"
            }`}
          >
            {submitting
              ? isApprove
                ? "Approving…"
                : "Rejecting…"
              : isApprove
                ? `Approve ${count}`
                : `Reject ${count}`}
          </button>
        </div>
      </div>
    </div>
  );
}
