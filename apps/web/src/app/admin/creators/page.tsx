"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  Creator,
  LibraryApiError,
  createCreator,
  deleteCreator,
  enrichCreatorFitfo,
  fetchCreatorSocialProfile,
  listCreators,
} from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

const PLATFORMS = ["tiktok", "instagram"] as const;

/** Known-good public paths (roster seeds may reference missing files). */
const TEAM_AVATAR_BY_HANDLE: Record<string, string> = {
  jacoboestreichercoaching: "/assets/team/jacob1.jpeg",
  jesse_wilson7: "/assets/team/jesse.jpg",
  nirvdoesfitness: "/assets/team/nirv.png",
  justinpf951: "/assets/team/justin.jpg",
  surajravuri: "/assets/team/suraj.jpg",
  nunoliftz: "/assets/team/nuno1.jpeg",
};

const STALE_AVATAR_PATHS = new Set([
  "/assets/team/jacob.jpg",
  "/assets/team/nuno.png",
]);

function creatorAvatarSrc(creator: Creator): string {
  const url = creator.avatar_url?.trim();
  if (url?.startsWith("http://") || url?.startsWith("https://")) {
    return url;
  }
  if (url && !STALE_AVATAR_PATHS.has(url)) {
    return url;
  }
  return TEAM_AVATAR_BY_HANDLE[creator.handle] ?? "/logo.png";
}

type CreatorType = "type_a" | "type_b" | "hybrid";

interface FitfoMeta {
  creator_type?: CreatorType;
  confidence?: number | null;
  training_profile_completeness?: number;
  missing_fields?: string[];
  demand_clusters?: unknown[];
  enriched_at?: string;
}

/** Read the FitFo enrichment blob off the creator's metadata, defensively. */
function fitfoMeta(creator: Creator): FitfoMeta | null {
  const meta = creator.metadata as Record<string, unknown> | undefined;
  const fitfo = meta?.fitfo;
  return fitfo && typeof fitfo === "object" ? (fitfo as FitfoMeta) : null;
}

const TYPE_BADGE: Record<CreatorType, { label: string; className: string }> = {
  type_a: {
    label: "Type A · Instructional",
    className: "border-emerald-700/50 bg-emerald-950/40 text-emerald-300",
  },
  type_b: {
    label: "Type B · Aesthetic",
    className: "border-amber-700/50 bg-amber-950/40 text-amber-300",
  },
  hybrid: {
    label: "Hybrid",
    className: "border-sky-700/50 bg-sky-950/40 text-sky-300",
  },
};

function CreatorTypeBadge({ creator }: { creator: Creator }) {
  const fitfo = fitfoMeta(creator);
  const type = fitfo?.creator_type;
  if (!type || !TYPE_BADGE[type]) {
    return (
      <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-text-muted">
        Unclassified
      </span>
    );
  }
  const badge = TYPE_BADGE[type];
  const completeness = fitfo?.training_profile_completeness;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${badge.className}`}
      title={
        fitfo?.enriched_at ? `Enriched ${fitfo.enriched_at}` : undefined
      }
    >
      {badge.label}
      {typeof completeness === "number" ? (
        <span className="opacity-70">· {Math.round(completeness * 100)}% profile</span>
      ) : null}
    </span>
  );
}

function CreatorAvatar({ creator }: { creator: Creator }) {
  const [src, setSrc] = useState(() => creatorAvatarSrc(creator));

  useEffect(() => {
    setSrc(creatorAvatarSrc(creator));
  }, [creator.avatar_url, creator.handle]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="h-14 w-14 shrink-0 rounded-full bg-surface-muted object-cover"
      onError={() => setSrc("/logo.png")}
    />
  );
}

export default function AdminCreatorsPage() {
  const [creators, setCreators] = useState<Creator[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]>("tiktok");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listCreators();
      setCreators(result.items);
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ADMIN_ENABLED) return;
    void refresh();
  }, [refresh]);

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

  const submit = async () => {
    if (!handle.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await createCreator({
        platform,
        handle: handle.trim(),
        display_name: displayName.trim() || null,
      });
      setHandle("");
      setDisplayName("");
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  };

  const fetchProfile = async (creator: Creator) => {
    setFetchingId(creator.id);
    setError(null);
    try {
      await fetchCreatorSocialProfile(creator.id);
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setFetchingId(null);
    }
  };

  const enrichFitfo = async (creator: Creator) => {
    setEnrichingId(creator.id);
    setError(null);
    try {
      await enrichCreatorFitfo(creator.id);
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setEnrichingId(null);
    }
  };

  const remove = async (creator: Creator) => {
    const label = creator.display_name || `@${creator.handle}`;
    const extra =
      creator.counts.total > 0
        ? ` This also deletes their ${creator.counts.total} workout${
            creator.counts.total === 1 ? "" : "s"
          }.`
        : "";
    if (!window.confirm(`Delete ${label}?${extra} This can't be undone.`)) return;
    setDeletingId(creator.id);
    setError(null);
    try {
      await deleteCreator(creator.id);
      await refresh();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-12">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold">Creators</h1>
          <nav className="mt-2 flex flex-wrap gap-x-4 text-sm">
            <Link href="/admin/library" className="text-text-muted hover:text-text-primary">
              Library
            </Link>
            <Link href="/admin/review" className="text-text-muted hover:text-text-primary">
              Review
            </Link>
          </nav>
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </header>

      <section className="mb-6 rounded-2xl border border-border bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm text-text-secondary sm:w-32">
            Platform
            <select
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary"
              value={platform}
              onChange={(e) =>
                setPlatform(e.target.value as (typeof PLATFORMS)[number])
              }
              disabled={saving}
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            Handle
            <input
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="handle"
              disabled={saving}
            />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            Name
            <input
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Display name"
              disabled={saving}
            />
          </label>
          <button
            onClick={() => void submit()}
            disabled={saving || !handle.trim()}
            className="cta-lift rounded-lg bg-primary px-4 py-2 font-medium text-white shadow disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Adding…" : "Add"}
          </button>
        </div>
      </section>

      {error && (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      {creators.length === 0 && !loading ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
          No coaches yet. Add coaches from the Coaching admin first.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {creators.map((creator) => (
            <li
              key={creator.id}
              className="rounded-2xl border border-border bg-surface p-4"
            >
              <div className="flex items-start gap-4">
                <CreatorAvatar creator={creator} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-text-primary">
                    {creator.display_name || `@${creator.handle}`}
                  </p>
                  <p className="truncate text-sm text-text-muted">
                    {creator.platform} · @{creator.handle}
                  </p>
                  <div className="mt-1.5">
                    <CreatorTypeBadge creator={creator} />
                  </div>
                  {creator.tagline ? (
                    <p className="mt-1 line-clamp-2 text-sm text-text-secondary">
                      {creator.tagline}
                    </p>
                  ) : null}
                  <p className="mt-2 text-xs text-text-secondary">
                    <span className="font-medium text-text-primary">
                      {creator.counts.total}
                    </span>{" "}
                    workouts ·{" "}
                    <span className="font-medium text-text-primary">
                      {creator.counts.approved}
                    </span>{" "}
                    approved ·{" "}
                    <span className="font-medium text-text-primary">
                      {creator.counts.pending}
                    </span>{" "}
                    pending
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-border-soft pt-4">
                <button
                  type="button"
                  onClick={() => void fetchProfile(creator)}
                  disabled={fetchingId === creator.id}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
                >
                  {fetchingId === creator.id ? "Fetching…" : "Fetch profile"}
                </button>
                <button
                  type="button"
                  onClick={() => void enrichFitfo(creator)}
                  disabled={enrichingId === creator.id}
                  className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/20 disabled:opacity-50"
                >
                  {enrichingId === creator.id ? "Enriching…" : "Enrich FitFo"}
                </button>
                <Link
                  href={`/admin/creators/${creator.id}/data-pipeline`}
                  className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/20"
                >
                  Pipeline
                </Link>
                <Link
                  href={`/admin/library?creator_id=${creator.id}`}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
                >
                  Library
                </Link>
                <button
                  type="button"
                  onClick={() => void remove(creator)}
                  disabled={deletingId === creator.id}
                  className="ml-auto rounded-lg border border-border px-3 py-1.5 text-sm text-text-muted transition hover:border-red-700/60 hover:text-red-400 disabled:opacity-50"
                >
                  {deletingId === creator.id ? "Deleting…" : "Delete"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
