"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Creator,
  GOALS,
  IN_FLIGHT_STATUSES,
  LibraryApiError,
  LibraryWorkout,
  MUSCLE_GROUPS,
  bulkReviewWorkouts,
  ingestWorkouts,
  listCreators,
  listWorkouts,
  retryWorkout,
  reviewWorkout,
  updateCreator,
  uploadCreatorAvatar,
} from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

const PLATFORMS = ["tiktok", "instagram"] as const;

interface CreatorEdit {
  platform: string;
  handle: string;
  display_name: string;
  avatar_url: string;
}

// Filter tabs map to a (processing_status[], approval_status[]) query.
type FilterKey =
  | "in_flight"
  | "ready"
  | "approved"
  | "rejected"
  | "failed"
  | "all";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "in_flight", label: "processing" },
  { key: "ready", label: "ready to review" },
  { key: "approved", label: "approved" },
  { key: "rejected", label: "rejected" },
  { key: "failed", label: "failed" },
  { key: "all", label: "all" },
];

function filterQuery(key: FilterKey): {
  processing_status?: string[];
  approval_status?: string[];
} {
  switch (key) {
    case "in_flight":
      return { processing_status: [...IN_FLIGHT_STATUSES] };
    case "ready":
      return { processing_status: ["ready"], approval_status: ["pending", "needs_review"] };
    case "approved":
      return { approval_status: ["approved"] };
    case "rejected":
      return { approval_status: ["rejected"] };
    case "failed":
      return { processing_status: ["failed"] };
    case "all":
    default:
      return {};
  }
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

function chipClass(active: boolean): string {
  return [
    "rounded-full px-3 py-1 text-xs font-medium transition cursor-pointer select-none",
    active
      ? "bg-primary-soft text-primary-soft-text border border-primary-bright/40"
      : "bg-surface-muted text-text-secondary border border-border hover:border-border-soft",
  ].join(" ");
}

const STATUS_BADGE: Record<string, string> = {
  queued: "bg-slate-700/60 text-slate-200",
  fetching: "bg-sky-800/60 text-sky-200",
  transcribing: "bg-sky-800/60 text-sky-200",
  parsing: "bg-amber-800/60 text-amber-200",
  ready: "bg-emerald-800/60 text-emerald-200",
  failed: "bg-red-800/60 text-red-200",
};

interface Edits {
  title: string;
  muscle_groups: string[];
  goals: string[];
  equipment: string;
}

function workoutToEdits(w: LibraryWorkout): Edits {
  return {
    title: w.title ?? "",
    muscle_groups: [...w.muscle_groups],
    goals: [...w.goals],
    equipment: w.equipment.join(", "),
  };
}

function LibraryPageInner() {
  const searchParams = useSearchParams();
  const creatorIdFilter = searchParams.get("creator_id");

  const [filter, setFilter] = useState<FilterKey>("ready");
  const [workouts, setWorkouts] = useState<LibraryWorkout[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [editsById, setEditsById] = useState<Record<string, Edits>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionPendingId, setActionPendingId] = useState<string | null>(null);
  const [bulkRunning, setBulkRunning] = useState<"approve" | "reject" | null>(null);

  // Creators (for the ingest dropdown)
  const [creators, setCreators] = useState<Creator[]>([]);

  // Inline "edit creator" panel (shown when a creator filter is active).
  const [creatorEdit, setCreatorEdit] = useState<CreatorEdit | null>(null);
  const [savingCreator, setSavingCreator] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [creatorSaved, setCreatorSaved] = useState(false);
  const populatedCreatorIdRef = useRef<string | null>(null);

  // Ingest panel
  const [urlsText, setUrlsText] = useState("");
  const [ingestCreatorId, setIngestCreatorId] = useState<string>(
    creatorIdFilter ?? "",
  );
  const [ingesting, setIngesting] = useState(false);
  const [ingestSummary, setIngestSummary] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = filterQuery(filter);
      const result = await listWorkouts({
        ...q,
        creator_id: creatorIdFilter,
        limit: 100,
      });
      setWorkouts(result.items);
      setCounts(result.counts);
      const edits: Record<string, Edits> = {};
      for (const w of result.items) edits[w.id] = workoutToEdits(w);
      setEditsById(edits);
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, [filter, creatorIdFilter]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    listCreators()
      .then((r) => setCreators(r.items))
      .catch(() => {});
  }, []);

  // Seed the edit form whenever the active creator becomes known / changes.
  // Guarded by id so refetches don't clobber in-progress edits.
  useEffect(() => {
    const current = creatorIdFilter
      ? creators.find((c) => c.id === creatorIdFilter)
      : null;
    if (!current) {
      populatedCreatorIdRef.current = null;
      setCreatorEdit(null);
      return;
    }
    if (populatedCreatorIdRef.current === current.id) return;
    populatedCreatorIdRef.current = current.id;
    setCreatorEdit({
      platform: current.platform,
      handle: current.handle,
      display_name: current.display_name ?? "",
      avatar_url: current.avatar_url ?? "",
    });
  }, [creatorIdFilter, creators]);

  // Live polling while anything is in flight.
  const inFlight = useMemo(
    () =>
      (counts.queued ?? 0) +
      (counts.fetching ?? 0) +
      (counts.transcribing ?? 0) +
      (counts.parsing ?? 0),
    [counts],
  );
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);
  useEffect(() => {
    if (!ADMIN_ENABLED || inFlight === 0) return;
    const id = setInterval(() => void refreshRef.current(), 4000);
    return () => clearInterval(id);
  }, [inFlight]);

  if (!ADMIN_ENABLED) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="font-display text-3xl font-bold">Admin disabled</h1>
        <p className="mt-4 text-text-secondary">
          Set{" "}
          <code className="rounded bg-surface-muted px-1">
            NEXT_PUBLIC_CORPUS_ADMIN_ENABLED=1
          </code>{" "}
          in <code className="rounded bg-surface-muted px-1">apps/web/.env</code>{" "}
          to enable this page.
        </p>
      </main>
    );
  }

  const activeCreator = creatorIdFilter
    ? creators.find((c) => c.id === creatorIdFilter)
    : null;

  const handleEdit = (id: string, patch: Partial<Edits>) => {
    setEditsById((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const toggleArrayValue = (
    id: string,
    field: "muscle_groups" | "goals",
    value: string,
  ) => {
    setEditsById((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      const current = existing[field];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      return { ...prev, [id]: { ...existing, [field]: next } };
    });
  };

  const saveCreator = async () => {
    if (!activeCreator || !creatorEdit || savingCreator) return;
    if (!creatorEdit.handle.trim()) {
      setError("Handle can't be empty.");
      return;
    }
    setSavingCreator(true);
    setCreatorSaved(false);
    setError(null);
    try {
      await updateCreator(activeCreator.id, {
        platform: creatorEdit.platform,
        handle: creatorEdit.handle.trim(),
        display_name: creatorEdit.display_name.trim() || null,
        avatar_url: creatorEdit.avatar_url.trim() || null,
      });
      const r = await listCreators();
      setCreators(r.items);
      setCreatorSaved(true);
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setSavingCreator(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCreator) return;
    e.target.value = "";
    setUploadingAvatar(true);
    setCreatorSaved(false);
    setError(null);
    try {
      const updated = await uploadCreatorAvatar(activeCreator.id, file);
      setCreatorEdit((prev) =>
        prev
          ? { ...prev, avatar_url: updated.avatar_url ?? prev.avatar_url }
          : prev,
      );
      const r = await listCreators();
      setCreators(r.items);
      setCreatorSaved(true);
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const submitIngest = async () => {
    const urls = urlsText
      .split(/[\n,]/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0 || ingesting) return;
    setIngesting(true);
    setIngestSummary(null);
    setError(null);
    try {
      const result = await ingestWorkouts({
        urls,
        creator_id: ingestCreatorId || null,
      });
      setUrlsText("");
      setIngestSummary(
        `queued ${result.queued} · enqueued ${result.enqueued}` +
          (result.enqueued < result.queued
            ? " (broker may be down — some not enqueued)"
            : ""),
      );
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setIngesting(false);
    }
  };

  const submitReview = async (
    w: LibraryWorkout,
    action: "approve" | "reject" | "needs_review",
  ) => {
    const edits = editsById[w.id];
    if (!edits) return;
    setActionPendingId(w.id);
    setError(null);
    try {
      await reviewWorkout(w.id, {
        action,
        title: edits.title.trim() || null,
        muscle_groups: edits.muscle_groups,
        goals: edits.goals,
        equipment: splitCsv(edits.equipment),
      });
      setWorkouts((prev) => prev.filter((x) => x.id !== w.id));
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setActionPendingId(null);
    }
  };

  const submitBulk = async (action: "approve" | "reject") => {
    const reviewable = workouts.filter((w) => w.processing_status === "ready");
    if (reviewable.length === 0 || bulkRunning) return;
    if (!window.confirm(`${action} all ${reviewable.length} ready workouts?`)) return;
    setBulkRunning(action);
    setError(null);
    try {
      await bulkReviewWorkouts({ action, ids: reviewable.map((w) => w.id) });
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setBulkRunning(null);
    }
  };

  const doRetry = async (w: LibraryWorkout) => {
    setActionPendingId(w.id);
    setError(null);
    try {
      await retryWorkout(w.id);
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setActionPendingId(null);
    }
  };

  const readyCount = workouts.filter((w) => w.processing_status === "ready").length;

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-12">
      <header className="mb-8">
        <h1 className="font-display text-3xl font-bold">
          Workout library{activeCreator ? ` · @${activeCreator.handle}` : ""}
        </h1>
        <p className="mt-2 text-text-secondary">
          Paste creator video links — they scrape, parse into workouts, and land
          here to review, tag, and approve.
        </p>
        <nav className="mt-3 flex gap-4 text-sm">
          <Link href="/admin/creators" className="font-medium text-primary hover:underline">
            ← Creators
          </Link>
          {activeCreator && (
            <Link href="/admin/library" className="text-text-muted hover:text-text-primary">
              Clear creator filter
            </Link>
          )}
        </nav>
      </header>

      {/* Edit creator (only when a single creator is in focus) */}
      {activeCreator && creatorEdit && (
        <section className="mb-8 rounded-2xl border border-border bg-surface p-5">
          <h2 className="mb-3 font-display text-lg font-semibold">Edit creator</h2>
          <div className="flex gap-4">
            <div className="flex shrink-0 flex-col items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={creatorEdit.avatar_url || "/logo.png"}
                alt=""
                className="h-16 w-16 rounded-full bg-surface-muted object-cover"
              />
              <label
                className={`cursor-pointer rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary ${
                  uploadingAvatar || savingCreator
                    ? "pointer-events-none opacity-50"
                    : ""
                }`}
              >
                {uploadingAvatar ? "Uploading…" : "Upload photo"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleAvatarUpload}
                  disabled={uploadingAvatar || savingCreator}
                />
              </label>
            </div>
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Platform
                <select
                  className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
                  value={creatorEdit.platform}
                  onChange={(e) =>
                    setCreatorEdit((p) =>
                      p ? { ...p, platform: e.target.value } : p,
                    )
                  }
                  disabled={savingCreator}
                >
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Handle
                <input
                  className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
                  value={creatorEdit.handle}
                  onChange={(e) =>
                    setCreatorEdit((p) =>
                      p ? { ...p, handle: e.target.value } : p,
                    )
                  }
                  placeholder="jacoboestreichercoaching"
                  disabled={savingCreator}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Display name
                <input
                  className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
                  value={creatorEdit.display_name}
                  onChange={(e) =>
                    setCreatorEdit((p) =>
                      p ? { ...p, display_name: e.target.value } : p,
                    )
                  }
                  placeholder="Jacob Oestreicher"
                  disabled={savingCreator}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-text-secondary sm:col-span-2">
                Avatar URL
                <input
                  className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
                  value={creatorEdit.avatar_url}
                  onChange={(e) =>
                    setCreatorEdit((p) =>
                      p ? { ...p, avatar_url: e.target.value } : p,
                    )
                  }
                  placeholder="https://…/avatar.jpg — or upload a photo"
                  disabled={savingCreator || uploadingAvatar}
                />
              </label>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button
              onClick={saveCreator}
              disabled={savingCreator || !creatorEdit.handle.trim()}
              className="cta-lift rounded-lg bg-primary px-4 py-2 font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingCreator ? "Saving…" : "Save creator"}
            </button>
            {creatorSaved && (
              <span className="text-sm text-emerald-400">Saved ✓</span>
            )}
          </div>
        </section>
      )}

      {/* Ingest */}
      <section className="mb-8 rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-3 font-display text-lg font-semibold">
          Bulk add by link
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm text-text-secondary sm:w-56">
            Creator (optional)
            <select
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
              value={ingestCreatorId}
              onChange={(e) => setIngestCreatorId(e.target.value)}
              disabled={ingesting}
            >
              <option value="">(unassigned)</option>
              {creators.map((c) => (
                <option key={c.id} value={c.id}>
                  @{c.handle}
                </option>
              ))}
            </select>
          </label>
        </div>
        <textarea
          className="mt-3 min-h-[120px] w-full resize-y rounded-lg border border-border bg-surface-muted px-3 py-2 font-mono text-sm text-text-primary outline-none focus:border-primary-bright"
          value={urlsText}
          onChange={(e) => setUrlsText(e.target.value)}
          placeholder={"One URL per line — paste up to 100…\nhttps://www.tiktok.com/@creator/video/123\nhttps://www.instagram.com/reel/abc/"}
          disabled={ingesting}
        />
        <div className="mt-3 flex items-center gap-3">
          <button
            onClick={submitIngest}
            disabled={ingesting || !urlsText.trim()}
            className="cta-lift rounded-lg bg-primary px-4 py-2 font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ingesting ? "Queuing…" : "Ingest links"}
          </button>
          {ingestSummary && (
            <span className="text-sm text-text-secondary">{ingestSummary}</span>
          )}
        </div>
      </section>

      {/* Live counts */}
      <section className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-text-secondary">Status:</span>
        {(["queued", "fetching", "transcribing", "parsing", "ready", "failed"] as const).map(
          (s) =>
            counts[s] ? (
              <span key={s} className="text-text-muted">
                {s} <span className="font-semibold text-text-primary">{counts[s]}</span>
              </span>
            ) : null,
        )}
        {inFlight > 0 && (
          <span className="ml-2 animate-pulse text-primary">● live</span>
        )}
      </section>

      {/* Filters */}
      <section className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={chipClass(filter === f.key)}
          >
            {f.label}
          </button>
        ))}
        <button
          onClick={refresh}
          disabled={loading}
          className="ml-auto rounded-lg border border-border px-3 py-1 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </section>

      {/* Bulk actions */}
      {readyCount > 0 && (
        <section className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3">
          <span className="text-sm text-text-secondary">
            {readyCount} ready workout{readyCount === 1 ? "" : "s"} visible:
          </span>
          <div className="ml-auto flex gap-2">
            <button
              onClick={() => submitBulk("approve")}
              disabled={bulkRunning !== null}
              className="cta-lift rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-50"
            >
              {bulkRunning === "approve" ? "Approving…" : `Approve all ${readyCount}`}
            </button>
            <button
              onClick={() => submitBulk("reject")}
              disabled={bulkRunning !== null}
              className="rounded-lg bg-red-700/80 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-50"
            >
              {bulkRunning === "reject" ? "Rejecting…" : `Reject all ${readyCount}`}
            </button>
          </div>
        </section>
      )}

      {error && (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {workouts.length === 0 && !loading && (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
          Nothing here. Paste some links above or switch filters.
        </div>
      )}

      <ul className="space-y-4">
        {workouts.map((w) => {
          const edits = editsById[w.id];
          const isPending = actionPendingId === w.id;
          const exerciseCount = (w.plan?.blocks ?? []).reduce(
            (acc, b) => acc + (b.exercises?.length ?? 0),
            0,
          );
          return (
            <li key={w.id} className="rounded-2xl border border-border bg-surface p-5">
              <div className="flex gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={w.thumbnail_display_url || "/og-image.png"}
                  alt=""
                  className="h-28 w-20 shrink-0 rounded-lg bg-surface-muted object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        STATUS_BADGE[w.processing_status] ?? "bg-surface-muted text-text-muted"
                      }`}
                    >
                      {w.processing_status}
                    </span>
                    <span className="text-text-muted">{w.platform}</span>
                    {w.creators?.handle && (
                      <span className="text-text-muted">@{w.creators.handle}</span>
                    )}
                    <a
                      href={w.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary-soft-text underline-offset-2 hover:underline"
                    >
                      source
                    </a>
                    {exerciseCount > 0 && (
                      <span className="text-text-muted">{exerciseCount} exercises</span>
                    )}
                  </div>

                  {w.processing_status === "failed" ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-sm text-red-300">{w.error || "Processing failed"}</p>
                      <button
                        onClick={() => doRetry(w)}
                        disabled={isPending}
                        className="rounded-lg border border-border px-3 py-1 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
                      >
                        {isPending ? "Retrying…" : "Retry"}
                      </button>
                    </div>
                  ) : w.processing_status !== "ready" ? (
                    <p className="text-sm text-text-muted">
                      Processing… this card will fill in automatically.
                    </p>
                  ) : (
                    edits && (
                      <input
                        className="w-full rounded-lg border border-border bg-surface-muted px-3 py-2 font-medium text-text-primary outline-none focus:border-primary-bright"
                        value={edits.title}
                        onChange={(e) => handleEdit(w.id, { title: e.target.value })}
                        placeholder="Workout title"
                        disabled={isPending}
                      />
                    )
                  )}
                </div>
              </div>

              {w.processing_status === "ready" && edits && (
                <>
                  {/* Plan preview (read-only) */}
                  {(w.plan?.blocks?.length ?? 0) > 0 && (
                    <div className="mt-4 rounded-lg border border-border bg-surface-muted/40 p-3 text-sm">
                      {(w.plan?.blocks ?? []).map((block, bi) => (
                        <div key={bi} className="mb-2 last:mb-0">
                          {block.name && (
                            <p className="font-medium text-text-secondary">{block.name}</p>
                          )}
                          <ul className="ml-4 list-disc text-text-muted">
                            {(block.exercises ?? []).map((ex, ei) => (
                              <li key={ei}>
                                {ex.name}
                                {ex.sets || ex.reps
                                  ? ` — ${ex.sets ?? "?"}×${ex.reps ?? "?"}`
                                  : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="flex flex-col gap-1 text-sm text-text-secondary">
                      muscle groups
                      <div className="flex flex-wrap gap-2">
                        {MUSCLE_GROUPS.map((mg) => (
                          <button
                            key={mg}
                            type="button"
                            onClick={() => toggleArrayValue(w.id, "muscle_groups", mg)}
                            className={chipClass(edits.muscle_groups.includes(mg))}
                            disabled={isPending}
                          >
                            {mg}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1 text-sm text-text-secondary">
                      goals
                      <div className="flex flex-wrap gap-2">
                        {GOALS.map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => toggleArrayValue(w.id, "goals", g)}
                            className={chipClass(edits.goals.includes(g))}
                            disabled={isPending}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex flex-col gap-1 text-sm text-text-secondary md:col-span-2">
                      equipment (comma-separated)
                      <input
                        className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
                        value={edits.equipment}
                        onChange={(e) => handleEdit(w.id, { equipment: e.target.value })}
                        disabled={isPending}
                      />
                    </label>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2">
                    <button
                      onClick={() => submitReview(w, "approve")}
                      disabled={isPending}
                      className="cta-lift rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-emerald-500 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => submitReview(w, "needs_review")}
                      disabled={isPending}
                      className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
                    >
                      Needs review
                    </button>
                    <button
                      onClick={() => submitReview(w, "reject")}
                      disabled={isPending}
                      className="rounded-lg bg-red-700/80 px-4 py-2 text-sm font-medium text-white hover:bg-red-600 disabled:opacity-50"
                    >
                      Reject
                    </button>
                    {isPending && (
                      <span className="self-center text-sm text-text-muted">working…</span>
                    )}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </main>
  );
}

export default function AdminLibraryPage() {
  return (
    <Suspense fallback={<main className="mx-auto min-h-screen max-w-5xl px-6 py-12" />}>
      <LibraryPageInner />
    </Suspense>
  );
}
