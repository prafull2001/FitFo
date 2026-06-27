"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  Creator,
  LibraryApiError,
  createCreator,
  deleteCreator,
  fetchCreatorSocialProfile,
  listCreators,
} from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

const PLATFORMS = ["tiktok", "instagram"] as const;

const WORKFLOW_STEPS = [
  {
    step: "1",
    title: "Auto roster",
    body: "Jacob, Jesse, Suraj, Justin, Nirv, and Nuno are created automatically.",
  },
  {
    step: "2",
    title: "Fetch profile",
    body: "TikTok/Instagram bio and photo pull in on load (when Apify is configured).",
  },
  {
    step: "3",
    title: "TikTok pipeline",
    body: "Sync videos, classify, and generate workout drafts per coach.",
  },
  {
    step: "4",
    title: "Live everywhere",
    body: "Approved coaches + workouts appear in the mobile app and coach dashboard.",
  },
] as const;

export default function AdminCreatorsPage() {
  const [creators, setCreators] = useState<Creator[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]>("tiktok");
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [fetchingId, setFetchingId] = useState<string | null>(null);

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
        avatar_url: avatarUrl.trim() || null,
      });
      setHandle("");
      setDisplayName("");
      setAvatarUrl("");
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
      <header className="mb-8">
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
          Coach ingest
        </p>
        <h1 className="font-display text-3xl font-bold">Creators</h1>
        <p className="mt-2 max-w-2xl text-text-secondary">
          Coaches and creators are the same thing. The launch roster syncs
          automatically whenever you open this page — Jesse, Suraj, Justin, and
          the rest appear here without a manual add step. Profile data is fetched
          from TikTok/Instagram in the background and flows into the coach
          dashboard.
        </p>
        <nav className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href="/admin/library" className="font-medium text-primary hover:underline">
            Workout library →
          </Link>
          <Link href="/admin/review" className="text-text-muted hover:text-text-primary">
            Corpus review
          </Link>
        </nav>
      </header>

      <section className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {WORKFLOW_STEPS.map((item) => (
          <div
            key={item.step}
            className="rounded-2xl border border-border bg-surface p-4"
          >
            <p className="text-xs font-bold uppercase tracking-wide text-primary">
              Step {item.step}
            </p>
            <p className="mt-1 font-medium text-text-primary">{item.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-text-secondary">
              {item.body}
            </p>
          </div>
        ))}
      </section>

      <section className="mb-8 rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-1 font-display text-lg font-semibold">Add creator</h2>
        <p className="mb-4 text-sm text-text-secondary">
          Optional — only for coaches outside the auto roster.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm text-text-secondary sm:w-36">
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
              placeholder="jacoboestreichercoaching"
              disabled={saving}
            />
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm text-text-secondary">
            Display name (optional)
            <input
              className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Jacob Oestreicher"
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
        <label className="mt-3 flex flex-col gap-1 text-sm text-text-secondary">
          Avatar URL (optional)
          <input
            className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-text-primary outline-none focus:border-primary-bright"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
            placeholder="https://…/avatar.jpg"
            disabled={saving}
          />
        </label>
      </section>

      {error && (
        <div className="mb-4 rounded-lg border border-red-700/60 bg-red-950/40 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <section className="mb-3 flex items-center gap-3">
        <span className="text-sm text-text-secondary">
          {creators.length} creator{creators.length === 1 ? "" : "s"}
        </span>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="ml-auto rounded-lg border border-border px-3 py-1 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </section>

      {creators.length === 0 && !loading ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
          Syncing roster… refresh in a moment.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {creators.map((creator) => (
            <li
              key={creator.id}
              className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={creator.avatar_url || "/logo.png"}
                  alt=""
                  className="h-12 w-12 rounded-full bg-surface-muted object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-text-primary">
                    {creator.display_name || `@${creator.handle}`}
                  </p>
                  <p className="truncate text-xs text-text-muted">
                    {creator.platform} · @{creator.handle}
                  </p>
                  {creator.tagline ? (
                    <p className="mt-0.5 truncate text-xs text-text-secondary">
                      {creator.tagline}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs text-text-secondary">
                    {creator.counts.total} workouts · {creator.counts.approved}{" "}
                    approved · {creator.counts.pending} pending
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchProfile(creator)}
                  disabled={fetchingId === creator.id}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
                >
                  {fetchingId === creator.id ? "Fetching…" : "Fetch profile"}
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
                  Profile & library
                </Link>
                <button
                  type="button"
                  onClick={() => void remove(creator)}
                  disabled={deletingId === creator.id}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-muted transition hover:border-red-700/60 hover:text-red-400 disabled:opacity-50"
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
