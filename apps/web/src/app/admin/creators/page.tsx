"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  Creator,
  LibraryApiError,
  createCreator,
  deleteCreator,
  listCreators,
} from "@/lib/library";

const ADMIN_ENABLED =
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "1" ||
  process.env.NEXT_PUBLIC_CORPUS_ADMIN_ENABLED === "true";

const PLATFORMS = ["tiktok", "instagram"] as const;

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
        <h1 className="font-display text-3xl font-bold">Creators</h1>
        <p className="mt-2 text-text-secondary">
          The coaches whose videos feed the workout library.
        </p>
        <nav className="mt-3 flex gap-4 text-sm">
          <Link href="/admin/library" className="font-medium text-primary hover:underline">
            Workout library →
          </Link>
          <Link href="/admin/review" className="text-text-muted hover:text-text-primary">
            Corpus review
          </Link>
        </nav>
      </header>

      <section className="mb-8 rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-3 font-display text-lg font-semibold">Add creator</h2>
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
            onClick={submit}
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
          onClick={refresh}
          disabled={loading}
          className="ml-auto rounded-lg border border-border px-3 py-1 text-sm text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </section>

      {creators.length === 0 && !loading ? (
        <div className="rounded-2xl border border-border bg-surface p-8 text-center text-text-secondary">
          No creators yet. Add one above.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {creators.map((creator) => (
            <li
              key={creator.id}
              className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-4"
            >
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
                <p className="mt-1 text-xs text-text-secondary">
                  {creator.counts.total} workouts · {creator.counts.approved}{" "}
                  approved · {creator.counts.pending} pending
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Link
                  href={`/admin/creators/${creator.id}/data-pipeline`}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
                >
                  Pipeline
                </Link>
                <Link
                  href={`/admin/library?creator_id=${creator.id}`}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary"
                >
                  Open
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
