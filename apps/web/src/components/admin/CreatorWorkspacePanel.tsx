"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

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
import { ingestCreatorById, CorpusApiError } from "@/lib/corpus";
import {
  addPipelineSource,
  PipelineApiError,
  syncCreatorSource,
  type PipelinePlatform,
} from "@/lib/pipeline";

const SCRAPE_PLATFORMS: { id: PipelinePlatform; label: string; hint: string }[] = [
  { id: "tiktok", label: "TikTok", hint: "TikTok posts for the video pipeline" },
  { id: "instagram", label: "Instagram", hint: "Instagram posts for the video pipeline" },
];

const FITFO_MODES: { id: FitfoEnrichCreatorType; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "type_a", label: "Type 1" },
  { id: "type_b", label: "Type 2" },
];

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

function cleanHandle(value: string): string {
  const trimmed = value.trim();
  const at = trimmed.match(/@([A-Za-z0-9._]+)/);
  if (at) return at[1].toLowerCase();
  if (trimmed.includes("tiktok.com") || trimmed.includes("instagram.com")) {
    return trimmed.replace(/\/+$/, "").split("/").pop()?.replace(/^@/, "")?.toLowerCase() ?? "";
  }
  return trimmed.replace(/^@+/, "").toLowerCase();
}

function readEnrichMode(creator: Creator): FitfoEnrichCreatorType {
  const fitfo = creator.metadata?.fitfo;
  if (fitfo && typeof fitfo === "object") {
    const type = (fitfo as { creator_type?: string }).creator_type;
    if (type === "type_a" || type === "type_b" || type === "hybrid") return type;
  }
  return "auto";
}

interface CreatorWorkspacePanelProps {
  creator: Creator;
  scrapeTiktokHandle?: string;
  scrapeInstagramHandle?: string;
  tiktokHandle?: string;
  instagramHandle?: string;
  syncing?: boolean;
  syncHint?: string | null;
  onUpdated?: () => void;
}

export function CreatorWorkspacePanel({
  creator,
  scrapeTiktokHandle: scrapeTiktokHandleProp = "",
  scrapeInstagramHandle: scrapeInstagramHandleProp = "",
  tiktokHandle: tiktokHandleProp = "",
  instagramHandle: instagramHandleProp = "",
  syncing = false,
  syncHint = null,
  onUpdated,
}: CreatorWorkspacePanelProps) {
  const router = useRouter();
  const [scrapePlatform, setScrapePlatform] = useState<PipelinePlatform>("tiktok");
  const [scrapeHandles, setScrapeHandles] = useState<Record<PipelinePlatform, string>>({
    tiktok: scrapeTiktokHandleProp,
    instagram: scrapeInstagramHandleProp,
  });
  const [tiktokHandle, setTiktokHandle] = useState(tiktokHandleProp);
  const [instagramHandle, setInstagramHandle] = useState(instagramHandleProp);
  const [enrichMode, setEnrichMode] = useState<FitfoEnrichCreatorType>(() =>
    readEnrichMode(creator),
  );

  const [busy, setBusy] = useState<
    null | "scrape" | "tiktok" | "instagram" | "corpus" | "enrich" | "delete"
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    setScrapeHandles({
      tiktok: scrapeTiktokHandleProp || tiktokHandleProp,
      instagram: scrapeInstagramHandleProp || instagramHandleProp,
    });
    setTiktokHandle(tiktokHandleProp);
    setInstagramHandle(instagramHandleProp);
    setEnrichMode(readEnrichMode(creator));
  }, [
    scrapeTiktokHandleProp,
    scrapeInstagramHandleProp,
    tiktokHandleProp,
    instagramHandleProp,
    creator.id,
    creator.metadata,
  ]);

  const scrapeHandle = scrapeHandles[scrapePlatform];
  const scrapeMeta = SCRAPE_PLATFORMS.find((p) => p.id === scrapePlatform)!;

  const corpus = creator.corpus_counts ?? {
    sources: 0,
    chunks: 0,
    approved_chunks: 0,
  };
  const corpusPending = Math.max(0, corpus.chunks - corpus.approved_chunks);

  const showError = (exc: unknown) => {
    if (exc instanceof LibraryApiError || exc instanceof PipelineApiError || exc instanceof CorpusApiError) {
      setError(exc.message);
      return;
    }
    setError(String(exc));
  };

  const saveTiktok = async () => {
    const handle = cleanHandle(tiktokHandle);
    if (!handle) {
      setError("Enter a TikTok handle.");
      return;
    }
    setBusy("tiktok");
    setError(null);
    setSuccess(null);
    try {
      const links = { ...(creator.social_links ?? {}), tiktok: `https://www.tiktok.com/@${handle}` };
      await updateCreator(creator.id, { social_links: links });
      setSuccess(`Saved TikTok @${handle}.`);
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const saveInstagram = async () => {
    const handle = cleanHandle(instagramHandle);
    if (!handle) {
      setError("Enter an Instagram handle.");
      return;
    }
    setBusy("instagram");
    setError(null);
    setSuccess(null);
    try {
      const links = {
        ...(creator.social_links ?? {}),
        instagram: `https://www.instagram.com/${handle}/`,
      };
      await updateCreator(creator.id, { social_links: links, platform: "instagram", handle });
      setSuccess(`Saved Instagram @${handle}.`);
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const fetchInstagramProfile = async () => {
    const handle = cleanHandle(instagramHandle);
    if (!handle) {
      setError("Enter an Instagram handle first.");
      return;
    }
    setBusy("instagram");
    setError(null);
    setSuccess(null);
    try {
      const links = {
        ...(creator.social_links ?? {}),
        instagram: `https://www.instagram.com/${handle}/`,
      };
      await updateCreator(creator.id, { social_links: links, platform: "instagram", handle });
      const result = await fetchCreatorSocialProfile(creator.id);
      if (result.found) {
        setSuccess("Fetched Instagram profile.");
      } else {
        setError(result.error || "Could not fetch Instagram profile.");
      }
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const runScrape = async () => {
    const handle = cleanHandle(scrapeHandle);
    if (!handle) {
      setError("Enter a handle to scrape.");
      return;
    }
    setBusy("scrape");
    setError(null);
    setSuccess(null);
    try {
      await addPipelineSource(creator.id, scrapePlatform, handle);
      await syncCreatorSource(creator.id, scrapePlatform, "recent", 30);
      setSuccess(
        `Scraping ${scrapeMeta.label} @${handle} — refresh in a moment for new posts.`,
      );
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const buildCorpus = async () => {
    const handle = cleanHandle(scrapeHandles.tiktok || tiktokHandle);
    if (!handle) {
      setError("Set a TikTok scrape handle or profile handle first.");
      return;
    }
    setBusy("corpus");
    setError(null);
    setSuccess(null);
    try {
      await ingestCreatorById(creator.id, {
        tiktok_handle: handle,
        results_per_page: 100,
        run_full_pipeline: true,
      });
      setSuccess(`Corpus build started for @${handle}. Refresh in ~1 minute.`);
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const enrichFitfo = async () => {
    setBusy("enrich");
    setError(null);
    setSuccess(null);
    try {
      await enrichCreatorFitfo(creator.id, { creatorType: enrichMode });
      setSuccess("FitFo profile enrichment started.");
      onUpdated?.();
    } catch (exc) {
      showError(exc);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const label = creator.display_name || `@${creator.handle}`;
    if (!window.confirm(`Delete ${label}? This can't be undone.`)) return;
    setBusy("delete");
    setError(null);
    try {
      await deleteCreator(creator.id);
      router.push("/admin/creators");
    } catch (exc) {
      showError(exc);
      setBusy(null);
    }
  };

  const inputClass =
    "rounded-lg border border-border bg-surface-muted px-3 py-2.5 text-[15px] text-text-primary outline-none focus:border-primary-bright disabled:opacity-60";

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={avatarSrc(creator)}
            alt=""
            className="h-14 w-14 shrink-0 rounded-full bg-surface-muted object-cover"
            onError={(e) => applyCreatorAvatarFallback(e.currentTarget)}
          />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold text-text-primary">
              {creator.display_name || `@${creator.handle}`}
            </p>
            <p className="text-sm text-text-muted">@{creator.handle}</p>
            <div className="mt-2">
              <CreatorTypeBadge creator={creator} />
            </div>
          </div>
          <div className="flex gap-3 text-xs text-text-muted">
            <MiniStat label="workouts" value={creator.counts.total} />
            <MiniStat label="approved" value={creator.counts.approved} />
            <MiniStat label="pending" value={creator.counts.pending} />
          </div>
        </div>
      </section>

      {error ? (
        <p className="rounded-lg border border-red-700/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="rounded-lg border border-emerald-800/50 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-300">
          {success}
        </p>
      ) : null}
      {syncing || syncHint ? (
        <p className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-primary">
          {syncHint ?? "Scraping posts…"}
        </p>
      ) : null}

      {/* Handles + Corpus — side by side on wide screens */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-4 text-sm font-semibold text-text-primary">Handles</h2>
        <div className="space-y-4">
          <div className="grid gap-3 lg:grid-cols-[8rem_minmax(0,1fr)_auto] lg:items-center">
            <div className="lg:pt-0.5">
              <p className="text-sm font-medium text-text-primary">Scrape</p>
              <p className="text-[11px] text-text-muted">{scrapeMeta.hint}</p>
            </div>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex shrink-0 rounded-lg border border-border bg-surface-muted p-0.5">
                {SCRAPE_PLATFORMS.map((platform) => {
                  const selected = scrapePlatform === platform.id;
                  return (
                    <button
                      key={platform.id}
                      type="button"
                      onClick={() => setScrapePlatform(platform.id)}
                      disabled={busy !== null}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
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
              <input
                className={`${inputClass} min-w-0 flex-1`}
                value={scrapeHandle}
                onChange={(e) =>
                  setScrapeHandles((prev) => ({
                    ...prev,
                    [scrapePlatform]: e.target.value,
                  }))
                }
                placeholder={
                  scrapePlatform === "tiktok" ? "@jessefitness" : "@cristianlagerfit"
                }
                disabled={busy !== null}
              />
            </div>
            <div className="flex lg:justify-end">
              <button
                type="button"
                onClick={() => void runScrape()}
                disabled={busy !== null || !scrapeHandle.trim()}
                className="cta-lift w-full shrink-0 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white shadow disabled:opacity-50 sm:w-auto"
              >
                {busy === "scrape" || syncing ? "Scraping…" : "Scrape"}
              </button>
            </div>
          </div>
          <HandleRow
            label="TikTok"
            hint="Profile link shown on FitFo"
            value={tiktokHandle}
            onChange={setTiktokHandle}
            placeholder="@username"
            disabled={busy !== null}
            inputClass={inputClass}
            actions={
              <button
                type="button"
                onClick={() => void saveTiktok()}
                disabled={busy !== null || !tiktokHandle.trim()}
                className="shrink-0 rounded-lg border border-border bg-surface-muted px-4 py-2.5 text-sm text-text-primary hover:border-text-muted disabled:opacity-50"
              >
                {busy === "tiktok" ? "Saving…" : "Save"}
              </button>
            }
          />
          <HandleRow
            label="Instagram"
            hint="Profile + avatar fetch"
            value={instagramHandle}
            onChange={setInstagramHandle}
            placeholder="@cristianlagerfit"
            disabled={busy !== null}
            inputClass={inputClass}
            actions={
              <>
                <button
                  type="button"
                  onClick={() => void saveInstagram()}
                  disabled={busy !== null || !instagramHandle.trim()}
                  className="shrink-0 rounded-lg border border-border bg-surface-muted px-4 py-2.5 text-sm text-text-primary hover:border-text-muted disabled:opacity-50"
                >
                  {busy === "instagram" ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => void fetchInstagramProfile()}
                  disabled={busy !== null || !instagramHandle.trim()}
                  className="shrink-0 rounded-lg border border-border bg-surface-muted px-4 py-2.5 text-sm text-text-primary hover:border-text-muted disabled:opacity-50"
                >
                  Fetch
                </button>
              </>
            }
          />
        </div>
      </section>

      {/* Corpus — one block */}
      <section className="rounded-2xl border border-border bg-surface p-5 xl:h-full">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-text-primary">Corpus</h2>
            <p className="mt-1 text-sm text-text-secondary">
              Knowledge base for programs and chat — transcribed TikTok content.
            </p>
          </div>
          <Link
            href="/admin/review"
            className="text-sm text-text-muted underline-offset-2 hover:text-text-primary hover:underline"
          >
            Review chunks →
          </Link>
        </div>

        <div className="mb-4 flex flex-wrap gap-2 text-xs">
          <CorpusChip label="sources" value={corpus.sources} />
          <CorpusChip label="chunks" value={corpus.chunks} />
          <CorpusChip label="approved" value={corpus.approved_chunks} />
          {corpusPending > 0 ? (
            <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-200/90">
              {corpusPending} to review
            </span>
          ) : corpus.sources > 0 ? (
            <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200/90">
              ready
            </span>
          ) : null}
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {FITFO_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setEnrichMode(mode.id)}
              disabled={busy !== null}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                enrichMode === mode.id
                  ? "border-sky-600/60 bg-sky-950/40 text-sky-200"
                  : "border-border bg-surface-muted text-text-secondary"
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void buildCorpus()}
            disabled={busy !== null}
            className="cta-lift rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white shadow disabled:opacity-50"
          >
            {busy === "corpus" ? "Building…" : "Build corpus"}
          </button>
          <button
            type="button"
            onClick={() => void enrichFitfo()}
            disabled={busy !== null}
            className="rounded-lg border border-sky-700/50 bg-sky-950/30 px-4 py-2.5 text-sm font-medium text-sky-300 disabled:opacity-50"
          >
            {busy === "enrich" ? "Enriching…" : "Enrich profile"}
          </button>
          <Link
            href={`/admin/library?creator_id=${creator.id}`}
            className="rounded-lg px-4 py-2.5 text-sm text-text-secondary underline-offset-2 hover:text-text-primary hover:underline"
          >
            Workout library →
          </Link>
        </div>
      </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-sm">
        <Link href="/admin/creators" className="text-text-muted hover:text-text-primary">
          ← All creators
        </Link>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy !== null}
          className="text-red-400/90 hover:text-red-300 disabled:opacity-50"
        >
          {busy === "delete" ? "Deleting…" : "Delete creator"}
        </button>
      </div>
    </div>
  );
}

function HandleRow({
  label,
  hint,
  value,
  onChange,
  placeholder,
  disabled,
  inputClass,
  actions,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  disabled: boolean;
  inputClass: string;
  actions: ReactNode;
}) {
  return (
    <div className="grid gap-2 lg:grid-cols-[8rem_minmax(0,1fr)_auto] lg:items-center">
      <div className="lg:pt-0.5">
        <p className="text-sm font-medium text-text-primary">{label}</p>
        <p className="text-[11px] text-text-muted">{hint}</p>
      </div>
      <input
        className={`${inputClass} w-full min-w-0`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
      <div className="flex flex-wrap gap-2 lg:justify-end">{actions}</div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <span>
      <span className="font-semibold tabular-nums text-text-primary">{value}</span> {label}
    </span>
  );
}

function CorpusChip({ label, value }: { label: string; value: number }) {
  return (
    <span className="rounded-lg bg-surface-muted px-2.5 py-1 text-text-secondary">
      <span className="font-semibold tabular-nums text-text-primary">{value}</span> {label}
    </span>
  );
}
