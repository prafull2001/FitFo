"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { CreatorTypeBadge } from "@/components/admin/CreatorTypeBadge";
import {
  Creator,
  LibraryApiError,
  deleteCreator,
  enrichCreatorFitfo,
  fetchCreatorSocialProfile,
} from "@/lib/library";

const TEAM_AVATAR_BY_HANDLE: Record<string, string> = {
  jacoboestreichercoaching: "/assets/team/jacob1.jpeg",
  jesse_wilson7: "/assets/team/jesse.jpg",
  nirvdoesfitness: "/assets/team/nirv.png",
  justinpf951: "/assets/team/justin.jpg",
  surajravuri: "/assets/team/suraj.jpg",
  nunoliftz: "/assets/team/nuno1.jpeg",
};

function avatarSrc(creator: Creator): string {
  const url = creator.avatar_url?.trim();
  if (url?.startsWith("http://") || url?.startsWith("https://")) return url;
  if (url) return url;
  return TEAM_AVATAR_BY_HANDLE[creator.handle] ?? "/logo.png";
}

interface CreatorWorkspacePanelProps {
  creator: Creator;
  onUpdated?: () => void;
}

export function CreatorWorkspacePanel({
  creator,
  onUpdated,
}: CreatorWorkspacePanelProps) {
  const router = useRouter();
  const [fetching, setFetching] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
      onUpdated?.();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    }
  };

  const remove = async () => {
    const label = creator.display_name || `@${creator.handle}`;
    const extra =
      creator.counts.total > 0
        ? ` This also deletes their ${creator.counts.total} workout${
            creator.counts.total === 1 ? "" : "s"
          }.`
        : "";
    if (!window.confirm(`Delete ${label}?${extra} This can't be undone.`)) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteCreator(creator.id);
      router.push("/admin/creators");
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
      setDeleting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarSrc(creator)}
          alt=""
          className="h-16 w-16 shrink-0 rounded-full bg-surface-muted object-cover"
          onError={(e) => {
            e.currentTarget.src = "/logo.png";
          }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold text-text-primary">
            {creator.display_name || `@${creator.handle}`}
          </p>
          <p className="text-sm text-text-muted">
            {creator.platform} · @{creator.handle}
          </p>
          <div className="mt-2">
            <CreatorTypeBadge creator={creator} />
          </div>
          {creator.tagline ? (
            <p className="mt-2 text-sm text-text-secondary">{creator.tagline}</p>
          ) : null}
        </div>
        <div className="flex gap-4 text-center text-xs">
          <StatPill label="Workouts" value={creator.counts.total} />
          <StatPill label="Approved" value={creator.counts.approved} />
          <StatPill label="Pending" value={creator.counts.pending} />
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-lg border border-red-700/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <div className="mt-5 border-t border-border-soft pt-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Creator setup
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                setFetching(true);
                try {
                  await fetchCreatorSocialProfile(creator.id);
                } finally {
                  setFetching(false);
                }
              })
            }
            disabled={fetching || enriching || deleting}
            className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary transition hover:border-text-muted disabled:opacity-50"
          >
            {fetching ? "Fetching…" : "Fetch social profile"}
          </button>
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                setEnriching(true);
                try {
                  await enrichCreatorFitfo(creator.id);
                } finally {
                  setEnriching(false);
                }
              })
            }
            disabled={fetching || enriching || deleting}
            className="rounded-lg border border-sky-700/50 bg-sky-950/30 px-3 py-2 text-sm font-medium text-sky-300 transition hover:bg-sky-950/50 disabled:opacity-50"
          >
            {enriching ? "Enriching…" : "Enrich FitFo profile"}
          </button>
          <Link
            href={`/admin/library?creator_id=${creator.id}`}
            className="rounded-lg px-3 py-2 text-sm text-text-secondary underline-offset-2 transition hover:text-text-primary hover:underline"
          >
            Open workout library →
          </Link>
        </div>
      </div>

      <div className="mt-5 border-t border-border-soft pt-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Danger zone
        </p>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={deleting || fetching || enriching}
          className="rounded-lg border border-red-800/60 bg-red-950/20 px-3 py-2 text-sm text-red-400 transition hover:bg-red-950/40 disabled:opacity-50"
        >
          {deleting ? "Deleting…" : "Delete creator"}
        </button>
      </div>
    </section>
  );
}

function StatPill({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-[4.5rem] rounded-xl border border-border-soft bg-surface-muted px-3 py-2">
      <p className="text-lg font-semibold tabular-nums text-text-primary">{value}</p>
      <p className="text-text-muted">{label}</p>
    </div>
  );
}
