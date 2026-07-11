"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brain, Loader2, Quote, RefreshCw, Sparkles } from "lucide-react";

import {
  CoachingApiError,
  buildCreatorBrain,
  getCreatorBrain,
  type CreatorBrain,
  type CreatorBrainSection,
  type CreatorBrainState,
} from "@/lib/coachingApi";

const POLL_MS = 5000;

const SECTION_ORDER = [
  "programming_philosophy",
  "exercise_preferences",
  "progression_rules",
  "nutrition_philosophy",
  "communication_tone",
  "injury_modifications",
  "beginner_vs_advanced",
  "never_recommends",
];

function stageLabel(brain: CreatorBrain | null | undefined): string {
  const stats = brain?.source_stats;
  switch (stats?.stage) {
    case "scraping":
      return "Scraping TikTok profile…";
    case "transcribing":
      return `Transcribing top videos… ${stats.transcribed ?? 0}/${stats.transcribe_target ?? 0} (${stats.videos_found ?? 0} videos found)`;
    case "distilling":
      return "Distilling the coaching system from everything scraped…";
    default:
      return "Building…";
  }
}

function ConfidenceBadge({ level }: { level: CreatorBrainSection["confidence"] }) {
  const cls =
    level === "high"
      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
      : level === "medium"
        ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
        : "border-border-soft bg-surface-muted text-text-muted";
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cls}`}>
      {level}
    </span>
  );
}

function SectionCard({ section }: { section: CreatorBrainSection }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-border-soft bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[14px] font-bold text-text-primary">{section.title}</h3>
        <ConfidenceBadge level={section.confidence} />
      </div>
      {section.summary ? (
        <p className="text-[13px] leading-snug text-text-secondary">{section.summary}</p>
      ) : null}
      {section.points.length ? (
        <ul className="space-y-1.5">
          {section.points.map((point) => (
            <li key={point} className="flex gap-2 text-[13px] leading-snug text-text-primary">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-primary" />
              {point}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] italic text-text-muted">
          Not enough source material for this yet.
        </p>
      )}
      {section.evidence.length ? (
        <div className="mt-1 space-y-1.5 border-t border-border-soft pt-2.5">
          {section.evidence.map((quote) => (
            <p key={quote} className="flex gap-1.5 text-[12px] italic leading-snug text-text-muted">
              <Quote size={11} className="mt-0.5 shrink-0" />
              “{quote}”
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function CreatorBrainPanel() {
  const [state, setState] = useState<CreatorBrainState | null>(null);
  const [loading, setLoading] = useState(true);
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);

  const brain = state?.brain ?? null;
  const running = brain?.status === "running";

  const load = useCallback(async () => {
    try {
      const next = await getCreatorBrain();
      setState(next);
      setError(null);
      return next;
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't load Creator Brain.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Prefill the handle once from the stored brain / coach profile.
  useEffect(() => {
    if (handleTouched || !state) return;
    const suggested = state.brain?.source_handle || state.default_handle || "";
    if (suggested) setHandle(suggested);
  }, [handleTouched, state]);

  // Poll while a build runs.
  useEffect(() => {
    if (!running) return;
    pollTimer.current = window.setInterval(() => void load(), POLL_MS);
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
    };
  }, [load, running]);

  const startBuild = async () => {
    if (starting || running) return;
    setStarting(true);
    setError(null);
    try {
      const next = await buildCreatorBrain(handle);
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't start the build.");
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[14px] text-text-muted">
        <Loader2 className="animate-spin" size={16} />
        Loading Creator Brain…
      </div>
    );
  }

  if (state && !state.enabled) {
    return (
      <p className="py-16 text-center text-[14px] text-text-muted">
        Creator Brain isn&apos;t available on this account yet.
      </p>
    );
  }

  const sections = brain?.sections ?? null;
  const orderedSections = sections
    ? SECTION_ORDER.map((key) => sections[key]).filter(Boolean)
    : [];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-primary">
              <Brain size={14} />
              Creator Brain
            </p>
            <h2
              className="mt-1 text-[22px] font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Your coaching system, extracted from your content
            </h2>
            <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-text-secondary">
              One click scrapes your TikTok, transcribes your top videos, and distills
              how you actually coach — programming philosophy, progression rules, tone,
              and what you never recommend. FitFo&apos;s agents operate through this
              approved knowledge.
            </p>
          </div>
          <div className="flex w-full max-w-sm flex-col gap-2">
            <label className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              TikTok handle
            </label>
            <div className="flex items-center gap-2">
              <div className="flex flex-1 items-center rounded-xl border border-border-soft bg-surface px-3">
                <span className="text-[14px] text-text-muted">@</span>
                <input
                  value={handle}
                  onChange={(e) => {
                    setHandle(e.target.value.replace(/^@/, ""));
                    setHandleTouched(true);
                  }}
                  placeholder="yourhandle"
                  disabled={running || starting}
                  className="w-full bg-transparent px-1.5 py-2.5 text-[14px] text-text-primary outline-none disabled:opacity-60"
                />
              </div>
              <button
                type="button"
                disabled={running || starting || !handle.trim()}
                onClick={() => void startBuild()}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {starting || running ? (
                  <Loader2 className="animate-spin" size={15} />
                ) : brain?.status === "completed" ? (
                  <RefreshCw size={15} />
                ) : (
                  <Sparkles size={15} />
                )}
                {brain?.status === "completed" ? "Rebuild brain" : "Build my brain"}
              </button>
            </div>
            {brain?.generated_at ? (
              <p className="text-[11px] text-text-muted">
                Last built {new Date(brain.generated_at).toLocaleString()} from @
                {brain.source_handle}
                {brain.source_stats?.videos_found
                  ? ` · ${brain.source_stats.videos_found} videos · ${brain.source_stats.transcribed ?? 0} transcripts`
                  : ""}
              </p>
            ) : null}
          </div>
        </div>

        {running ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-[13px] text-text-secondary">
            <Loader2 className="animate-spin text-primary" size={15} />
            {stageLabel(brain)} This takes a few minutes — you can leave this page.
          </div>
        ) : null}
        {brain?.status === "failed" ? (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-200">
            Last build failed: {brain.error || "unknown error"}. Tweak the handle and try again.
          </p>
        ) : null}
        {error ? (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-200">
            {error}
          </p>
        ) : null}
      </div>

      {orderedSections.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {orderedSections.map((section) => (
            <SectionCard key={section.title} section={section} />
          ))}
        </div>
      ) : !running ? (
        <p className="py-10 text-center text-[13px] text-text-muted">
          No brain built yet — enter your TikTok handle and hit the button.
        </p>
      ) : null}
    </div>
  );
}
