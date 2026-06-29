"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { CreatorTypeBadge } from "@/components/admin/CreatorTypeBadge";
import { CREATOR_AVATAR_FALLBACK } from "@/components/admin/creatorAvatarFallback";
import {
  Creator,
  CreatorCorpusCounts,
  LibraryApiError,
  createCreator,
  listCreators,
} from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

const PLATFORMS = ["tiktok", "instagram"] as const;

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
  return TEAM_AVATAR_BY_HANDLE[creator.handle] ?? CREATOR_AVATAR_FALLBACK;
}

function CreatorAvatar({ creator }: { creator: Creator }) {
  const [src, setSrc] = useState(() => creatorAvatarSrc(creator));
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    setSrc(creatorAvatarSrc(creator));
    setFallback(false);
  }, [creator.avatar_url, creator.handle]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="h-12 w-12 shrink-0 rounded-full bg-surface-muted object-cover"
      onError={() => {
        if (fallback) return;
        setFallback(true);
        setSrc(CREATOR_AVATAR_FALLBACK);
      }}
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

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-12">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold">Creators</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Open a coach to run pipeline sync, enrich profiles, and manage workouts.
          </p>
          <nav className="mt-2 flex flex-wrap gap-x-4 text-sm">
            <Link href="/admin/library" className="text-text-muted hover:text-text-primary">
              Library
            </Link>
            <Link href="/admin/review" className="text-text-muted hover:text-text-primary">
              Corpus review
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
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {creators.map((creator) => (
            <li key={creator.id}>
              <Link
                href={`/admin/creators/${creator.id}/data-pipeline`}
                className="group flex flex-col rounded-2xl border border-border bg-surface p-4 transition hover:border-primary/40 hover:bg-surface-muted/30"
              >
                <div className="flex items-start gap-3">
                  <CreatorAvatar creator={creator} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-text-primary group-hover:text-primary">
                      {creator.display_name || `@${creator.handle}`}
                    </p>
                    <p className="truncate text-sm text-text-muted">
                      @{creator.handle}
                    </p>
                    <div className="mt-1.5">
                      <CreatorTypeBadge creator={creator} />
                    </div>
                  </div>
                  <span
                    className="shrink-0 text-text-muted transition group-hover:translate-x-0.5 group-hover:text-primary"
                    aria-hidden
                  >
                    →
                  </span>
                </div>

                {creator.tagline ? (
                  <p className="mt-3 line-clamp-2 text-sm text-text-secondary">
                    {creator.tagline}
                  </p>
                ) : null}

                <div className="mt-4 space-y-2">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <CountChip label="workouts" value={creator.counts.total} />
                    <CountChip label="approved" value={creator.counts.approved} />
                    <CountChip label="pending" value={creator.counts.pending} />
                  </div>
                  <CorpusRow counts={creator.corpus_counts} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function CountChip({ label, value }: { label: string; value: number }) {
  return (
    <span className="rounded-lg bg-surface-muted px-2.5 py-1 text-text-secondary">
      <span className="font-semibold tabular-nums text-text-primary">{value}</span>{" "}
      {label}
    </span>
  );
}

function CorpusRow({ counts }: { counts?: CreatorCorpusCounts }) {
  const sources = counts?.sources ?? 0;
  const chunks = counts?.chunks ?? 0;
  const approved = counts?.approved_chunks ?? 0;
  const pending = Math.max(0, chunks - approved);
  const hasCorpus = sources > 0 || chunks > 0;

  return (
    <div className="rounded-xl border border-border/80 bg-surface-muted/40 px-3 py-2">
      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">
        Corpus
      </p>
      <div className="flex flex-wrap gap-2 text-xs">
        <CountChip label="sources" value={sources} />
        <CountChip label="chunks" value={chunks} />
        <CountChip label="approved" value={approved} />
        {pending > 0 ? (
          <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-200/90">
            <span className="font-semibold tabular-nums">{pending}</span> review
          </span>
        ) : hasCorpus ? (
          <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200/90">
            ready
          </span>
        ) : (
          <span className="rounded-lg border border-border px-2.5 py-1 text-text-muted">
            not ingested
          </span>
        )}
      </div>
    </div>
  );
}
