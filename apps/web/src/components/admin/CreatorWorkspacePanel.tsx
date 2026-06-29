"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { CreatorTypeBadge } from "@/components/admin/CreatorTypeBadge";
import {
  applyCreatorAvatarFallback,
  CREATOR_AVATAR_FALLBACK,
} from "@/components/admin/creatorAvatarFallback";
import {
  Creator,
  LibraryApiError,
  deleteCreator,
  enrichCreatorFitfo,
  fetchCreatorSocialProfile,
  updateCreator,
  type FitfoEnrichCreatorType,
} from "@/lib/library";

const PLATFORMS = ["tiktok", "instagram"] as const;

const FITFO_ENRICH_MODES: {
  id: FitfoEnrichCreatorType;
  label: string;
  hint: string;
}[] = [
  {
    id: "auto",
    label: "Auto",
    hint: "Classify from a TikTok sample (videos + comments).",
  },
  {
    id: "type_a",
    label: "Type 1",
    hint: "Extract training profile from existing instructional content.",
  },
  {
    id: "type_b",
    label: "Type 2",
    hint: "Infer demand from comments; collect missing knowledge from the creator.",
  },
];

function readEnrichMode(creator: Creator): FitfoEnrichCreatorType {
  const meta = creator.metadata as Record<string, unknown> | undefined;
  const fitfo = meta?.fitfo;
  if (fitfo && typeof fitfo === "object") {
    const type = (fitfo as { creator_type?: string }).creator_type;
    if (type === "type_a" || type === "type_b" || type === "hybrid") {
      return type;
    }
  }
  return "auto";
}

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
  return TEAM_AVATAR_BY_HANDLE[creator.handle] ?? CREATOR_AVATAR_FALLBACK;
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
  const [platform, setPlatform] = useState(creator.platform || "tiktok");
  const [handle, setHandle] = useState(creator.handle || "");
  const [savingSource, setSavingSource] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [enrichMode, setEnrichMode] = useState<FitfoEnrichCreatorType>(() =>
    readEnrichMode(creator),
  );
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    setPlatform(creator.platform || "tiktok");
    setHandle(creator.handle || "");
    setEnrichMode(readEnrichMode(creator));
  }, [creator.platform, creator.handle, creator.id, creator.metadata]);

  const sourceDirty =
    platform !== (creator.platform || "tiktok") ||
    handle.trim().replace(/^@/, "").toLowerCase() !== (creator.handle || "").toLowerCase();

  const saveSocialSource = async () => {
    const cleaned = handle.trim().replace(/^@/, "").toLowerCase();
    if (!cleaned) {
      setError("Enter a handle to fetch from.");
      return;
    }
    setSavingSource(true);
    setError(null);
    setSuccess(null);
    try {
      await updateCreator(creator.id, { platform, handle: cleaned });
      setSuccess(`Saved ${platform} · @${cleaned} as the fetch source.`);
      onUpdated?.();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setSavingSource(false);
    }
  };

  const fetchSocialProfile = async () => {
    const cleaned = handle.trim().replace(/^@/, "").toLowerCase();
    if (!cleaned) {
      setError("Enter a handle to fetch from.");
      return;
    }
    setFetching(true);
    setError(null);
    setSuccess(null);
    try {
      if (sourceDirty) {
        await updateCreator(creator.id, { platform, handle: cleaned });
      }
      const result = await fetchCreatorSocialProfile(creator.id);
      if (result.found) {
        const fields = result.updated_fields?.length
          ? result.updated_fields.join(", ")
          : "profile";
        setSuccess(`Fetched social profile (${fields}).`);
      } else {
        setError(result.error || "Could not fetch profile for this handle.");
      }
      onUpdated?.();
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setFetching(false);
    }
  };

  const enrichFitfo = async () => {
    setEnriching(true);
    setError(null);
    setSuccess(null);
    try {
      await enrichCreatorFitfo(creator.id, { creatorType: enrichMode });
      const modeLabel =
        enrichMode === "type_a"
          ? "Type 1"
          : enrichMode === "type_b"
            ? "Type 2"
            : "auto-classify";
      setSuccess(
        `FitFo enrichment started (${modeLabel}) — refresh in ~1 minute to see results. TikTok handle required for scrape.`,
      );
    } catch (exc) {
      setError(exc instanceof LibraryApiError ? exc.message : String(exc));
    } finally {
      setEnriching(false);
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

  const selectedEnrichHint =
    FITFO_ENRICH_MODES.find((mode) => mode.id === enrichMode)?.hint ?? "";

  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarSrc(creator)}
          alt=""
          className="h-16 w-16 shrink-0 rounded-full bg-surface-muted object-cover"
          onError={(e) => applyCreatorAvatarFallback(e.currentTarget)}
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
      {success ? (
        <p className="mt-4 rounded-lg border border-emerald-800/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-300">
          {success}
        </p>
      ) : null}

      <div className="mt-5 border-t border-border-soft pt-5">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Social profile source
        </p>
        <p className="mb-3 text-sm text-text-secondary">
          Choose which account to pull avatar, bio, and links from. This can differ
          from the pipeline TikTok handle below.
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
              disabled={savingSource || fetching}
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
              placeholder="@username"
              disabled={savingSource || fetching}
            />
          </label>
          <button
            type="button"
            onClick={() => void saveSocialSource()}
            disabled={savingSource || fetching || !handle.trim() || !sourceDirty}
            className="rounded-lg border border-border bg-surface-muted px-4 py-2 text-sm text-text-primary transition hover:border-text-muted disabled:opacity-50"
          >
            {savingSource ? "Saving…" : "Save source"}
          </button>
        </div>
      </div>

      <div className="mt-5 border-t border-border-soft pt-5">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-text-muted">
          Creator setup
        </p>
        <div className="mb-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            FitFo scrape mode
          </p>
          <div className="flex flex-wrap gap-2">
            {FITFO_ENRICH_MODES.map((mode) => {
              const selected = enrichMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setEnrichMode(mode.id)}
                  disabled={fetching || enriching || deleting || savingSource}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${
                    selected
                      ? "border-sky-600/60 bg-sky-950/40 text-sky-200"
                      : "border-border bg-surface-muted text-text-secondary hover:border-text-muted hover:text-text-primary"
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-sm text-text-secondary">{selectedEnrichHint}</p>
          <p className="mt-1 text-xs text-text-muted">
            Enrichment scrapes TikTok (not Instagram). Set platform to TikTok above
            if needed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void fetchSocialProfile()}
            disabled={fetching || enriching || deleting || savingSource || !handle.trim()}
            className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-text-primary transition hover:border-text-muted disabled:opacity-50"
          >
            {fetching ? "Fetching…" : "Fetch social profile"}
          </button>
          <button
            type="button"
            onClick={() => void enrichFitfo()}
            disabled={fetching || enriching || deleting || savingSource}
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
