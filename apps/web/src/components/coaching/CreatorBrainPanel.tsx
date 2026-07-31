"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Ban,
  Brain,
  Bug,
  ChevronDown,
  Database,
  Dumbbell,
  ExternalLink,
  HeartPulse,
  Loader2,
  Megaphone,
  MessageCircle,
  Mic,
  PencilLine,
  Plus,
  Salad,
  Sparkles,
  TrendingUp,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  CoachingApiError,
  buildCreatorBrain,
  generateCreatorBrainAnnounceDraft,
  getCreatorBrain,
  getCreatorBrainData,
  normalizeAnnounceDraftPack,
  runCreatorBrainDataPass,
  saveCreatorBrainSection,
  toggleCreatorBrainDataCron,
  type CreatorBrain,
  type CreatorBrainAnnounceDraft,
  type CreatorBrainAnnounceDraftPack,
  type CreatorBrainDataStatus,
  type CreatorBrainSection,
  type CreatorBrainSectionPreview,
  type CreatorBrainState,
} from "@/lib/coachingApi";
import { ChatAnnouncementPreview } from "./ChatAnnouncementPreview";
import { CoachVoiceSetupCard } from "./CoachVoiceSetupCard";
import { CreatorPageAnnouncementPreview } from "./CreatorPageAnnouncementPreview";
import { ExerciseCombobox } from "./ExerciseCombobox";

const POLL_MS = 1500;

const SECTION_ORDER = [
  "programming_philosophy",
  "exercise_preferences",
  "progression_rules",
  "nutrition_philosophy",
  "communication_tone",
  "injury_modifications",
  "beginner_vs_advanced",
  "never_recommends",
] as const;

type SectionKey = (typeof SECTION_ORDER)[number];

const SECTION_META: Record<
  SectionKey,
  { label: string; title: string; icon: LucideIcon; blurb: string; placeholder: string }
> = {
  programming_philosophy: {
    label: "Programming",
    title: "Programming philosophy",
    icon: Dumbbell,
    blurb: "Splits, volume, and how you structure training",
    placeholder: "e.g. Every block starts with a 4-day upper/lower split",
  },
  exercise_preferences: {
    label: "Exercises",
    title: "Exercise preferences",
    icon: TrendingUp,
    blurb: "Movements you favor, cues, and equipment leanings",
    placeholder: "e.g. Trap bar deadlift over conventional for most clients",
  },
  progression_rules: {
    label: "Progression",
    title: "Progression rules",
    icon: Sparkles,
    blurb: "How you advance load, reps, and difficulty",
    placeholder: "e.g. Add load once they hit the top of the rep range twice",
  },
  nutrition_philosophy: {
    label: "Nutrition",
    title: "Nutrition philosophy",
    icon: Salad,
    blurb: "Calories, protein, flexibility, and diet approach",
    placeholder: "e.g. Protein first, 1g per lb of goal bodyweight",
  },
  communication_tone: {
    label: "Tone",
    title: "Communication tone",
    icon: MessageCircle,
    blurb: "How you talk to clients — energy and phrasing",
    placeholder: "e.g. Direct and warm, never hype-y or drill-sergeant",
  },
  injury_modifications: {
    label: "Injuries",
    title: "Injury modification rules",
    icon: HeartPulse,
    blurb: "Adjustments around pain and limitations",
    placeholder: "e.g. Swap back squats for split squats on any knee pain",
  },
  beginner_vs_advanced: {
    label: "Experience",
    title: "Beginner vs advanced decision rules",
    icon: UserRound,
    blurb: "How advice changes by client level",
    placeholder: "e.g. Beginners get full-body 3x/week before any split",
  },
  never_recommends: {
    label: "Never recommend",
    title: "Things they never recommend",
    icon: Ban,
    blurb: "Things you warn against or refuse to program",
    placeholder: "e.g. Never program upright rows",
  },
};

/** A blank canvas for coaches authoring a section before any TikTok build. */
function emptySection(key: SectionKey): CreatorBrainSection {
  return {
    title: SECTION_META[key].title,
    summary: "",
    points: [],
    evidence: [],
    confidence: "low",
    manual_points: [],
    manual_summary: "",
    has_manual: false,
  };
}

type FlowPhase = "setup" | "building" | "active";

function brainIsSyncing(brain: CreatorBrain | null | undefined): boolean {
  if (!brain) return false;
  if (brain.status === "running") return true;
  const stage = brain.source_stats?.stage;
  return stage === "scraping" || stage === "transcribing" || stage === "distilling";
}

function brainIsLive(brain: CreatorBrain | null | undefined): boolean {
  if (!brain) return false;
  const status = brain.status === "completed" ? "active" : brain.status;
  return Boolean(status === "active" && brain.sections);
}

function hasSectionContent(brain: CreatorBrain | null | undefined): boolean {
  const sections = brain?.sections;
  if (!sections) return false;
  return Object.values(sections).some(
    (section) => Boolean(section.summary?.trim() || section.points.length > 0),
  );
}

function stageLabel(brain: CreatorBrain | null | undefined): string {
  const stats = brain?.source_stats;
  switch (stats?.stage) {
    case "scraping":
      return "Scraping your TikTok profile";
    case "transcribing":
      return `Transcribing top videos (${stats.transcribed ?? 0}/${stats.transcribe_target ?? 0})`;
    case "distilling": {
      const done = stats.sections_done ?? 0;
      const total = stats.sections_total ?? SECTION_ORDER.length;
      return done
        ? `Distilling coaching rules (${done}/${total})`
        : "Distilling your coaching rules";
    }
    default:
      return "Building your brain";
  }
}

function buildSteps(brain: CreatorBrain | null | undefined) {
  const stage = brain?.source_stats?.stage;
  const transcribed = brain?.source_stats?.transcribed ?? 0;
  const transcribeTarget = brain?.source_stats?.transcribe_target ?? 0;
  const sectionsDone = brain?.source_stats?.sections_done ?? 0;
  const sectionsTotal = brain?.source_stats?.sections_total ?? SECTION_ORDER.length;
  return [
    {
      key: "scraping",
      label: "Scrape TikTok",
      detail: brain?.source_stats?.videos_found
        ? `${brain.source_stats.videos_found} videos found`
        : "Pulling recent posts and captions",
      done: stage === "transcribing" || stage === "distilling" || stage === "done",
      active: stage === "scraping" || !stage,
    },
    {
      key: "transcribing",
      label: "Transcribe top videos",
      detail: transcribeTarget ? `${transcribed}/${transcribeTarget} transcripts` : "Capturing what you actually say",
      done: stage === "distilling" || stage === "done",
      active: stage === "transcribing",
    },
    {
      key: "distilling",
      label: "Distill coaching rules",
      detail:
        stage === "distilling" && sectionsDone
          ? `${sectionsDone}/${sectionsTotal} areas distilled`
          : "Eight knowledge areas from your content",
      done: stage === "done",
      active: stage === "distilling",
    },
  ];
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

function AgentOrb({ busy = false }: { busy?: boolean }) {
  return (
    <div className="relative flex h-10 w-10 shrink-0 items-center justify-center">
      <span
        aria-hidden
        className={`creator-brain-orb-ring absolute inset-0 rounded-full border border-primary/30 bg-primary/8 ${
          busy ? "creator-brain-orb-busy" : ""
        }`}
      />
      <Brain size={17} className="relative text-primary" />
    </div>
  );
}

function TypingDots() {
  return (
    <div className="creator-brain-msg flex gap-3" aria-hidden>
      <AgentOrb busy />
      <div className="flex items-center gap-1.5 pt-3">
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
        <span className="creator-brain-dot h-1.5 w-1.5 rounded-full bg-text-muted" />
      </div>
    </div>
  );
}

function AgentMessage({
  children,
  delayMs = 0,
  showOrb = true,
  busy = false,
  animate = true,
}: {
  children: ReactNode;
  delayMs?: number;
  showOrb?: boolean;
  busy?: boolean;
  animate?: boolean;
}) {
  return (
    <div
      className={`flex gap-3 ${animate ? "creator-brain-msg" : ""}`}
      style={animate ? { animationDelay: `${delayMs}ms` } : undefined}
    >
      {showOrb ? <AgentOrb busy={busy} /> : <div className="w-10 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1 pt-1 text-[15px] leading-relaxed text-text-secondary">
        {children}
      </div>
    </div>
  );
}

function CreatorBrainMotionStyles() {
  return (
    <style>{`
      @keyframes creator-brain-fade-up {
        from { opacity: 0; transform: translateY(14px); filter: blur(4px); }
        to { opacity: 1; transform: translateY(0); filter: blur(0); }
      }
      @keyframes creator-brain-chip {
        from { opacity: 0; transform: translateY(8px) scale(0.96); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes creator-brain-orb {
        0%, 100% { transform: scale(1); border-color: rgba(255,90,20,0.28); }
        50% { transform: scale(1.06); border-color: rgba(255,90,20,0.5); }
      }
      @keyframes creator-brain-dot {
        0%, 80%, 100% { opacity: 0.28; transform: translateY(0); }
        40% { opacity: 1; transform: translateY(-2px); }
      }
      @keyframes creator-brain-sheen {
        0% { transform: translateX(-120%); }
        100% { transform: translateX(120%); }
      }
      .creator-brain-msg {
        animation: creator-brain-fade-up 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .creator-brain-chip {
        animation: creator-brain-chip 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .creator-brain-orb-ring {
        animation: creator-brain-orb 4.5s ease-in-out infinite;
      }
      .creator-brain-orb-busy {
        animation: creator-brain-orb 1.4s ease-in-out infinite;
      }
      .creator-brain-dot {
        animation: creator-brain-dot 1.2s ease-in-out infinite;
      }
      .creator-brain-dot:nth-child(2) { animation-delay: 0.15s; }
      .creator-brain-dot:nth-child(3) { animation-delay: 0.3s; }
      .creator-brain-cta {
        position: relative;
        overflow: hidden;
      }
      .creator-brain-cta::after {
        content: "";
        position: absolute;
        inset: 0;
        background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.35) 50%, transparent 65%);
        transform: translateX(-120%);
        pointer-events: none;
      }
      .creator-brain-cta:not(:disabled):hover::after {
        animation: creator-brain-sheen 0.85s ease;
      }
      @keyframes creator-brain-debug-pulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(251, 191, 36, 0.25); }
        50% { box-shadow: 0 0 0 6px rgba(251, 191, 36, 0); }
      }
      .creator-brain-debug-btn {
        position: relative;
        overflow: hidden;
        transition: transform 0.2s ease, border-color 0.2s ease, background 0.2s ease;
      }
      .creator-brain-debug-btn::after {
        content: "";
        position: absolute;
        inset: 0;
        background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,0.22) 50%, transparent 65%);
        transform: translateX(-120%);
        pointer-events: none;
      }
      .creator-brain-debug-btn-busy {
        animation: creator-brain-debug-pulse 1.4s ease-in-out infinite;
      }
      .creator-brain-debug-btn-busy::after {
        animation: creator-brain-sheen 1.1s ease-in-out infinite;
      }
      .creator-brain-debug-panel {
        animation: creator-brain-fade-up 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .creator-brain-input:focus-within {
        border-color: rgba(255,90,20,0.45);
        box-shadow: 0 0 0 3px rgba(255,90,20,0.08);
      }
      @media (prefers-reduced-motion: reduce) {
        .creator-brain-msg,
        .creator-brain-chip,
        .creator-brain-orb-ring,
        .creator-brain-orb-busy,
        .creator-brain-dot,
        .creator-brain-cta:not(:disabled):hover::after,
        .creator-brain-debug-btn-busy,
        .creator-brain-debug-btn-busy::after,
        .creator-brain-debug-panel {
          animation: none !important;
        }
      }
    `}</style>
  );
}

const INTRO_SEEN_KEY = "fitfo.creator-brain.intro-seen";

function hasSeenCreatorBrainIntro(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markCreatorBrainIntroSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {
    // ignore quota / private mode
  }
}

function SetupPhase({
  handle,
  setHandle,
  setHandleTouched,
  starting,
  running,
  brain,
  error,
  onBuild,
  onDebugOne,
  onWriteManually,
}: {
  handle: string;
  setHandle: (value: string) => void;
  setHandleTouched: (value: boolean) => void;
  starting: boolean;
  running: boolean;
  brain: CreatorBrain | null;
  error: string | null;
  onBuild: () => void;
  onDebugOne: () => void;
  onWriteManually: () => void;
}) {
  const failed = brain?.status === "failed";
  const canSubmit = Boolean(handle.trim()) && !running && !starting;
  const [mode, setMode] = useState<"pending" | "animate" | "static">("pending");
  const [beat, setBeat] = useState(0);
  const animateIntro = mode === "animate";

  useEffect(() => {
    if (hasSeenCreatorBrainIntro()) {
      setBeat(3);
      setMode("static");
      return;
    }
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setBeat(3);
      setMode("static");
      markCreatorBrainIntroSeen();
      return;
    }
    setMode("animate");
    const timers = [
      window.setTimeout(() => setBeat(1), 420),
      window.setTimeout(() => setBeat(2), 1100),
      window.setTimeout(() => {
        setBeat(3);
        markCreatorBrainIntroSeen();
      }, 1780),
    ];
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, []);

  if (mode === "pending") {
    return (
      <div className="relative mx-auto w-full max-w-2xl py-8">
        <div className="h-24 rounded-2xl bg-surface/40" aria-hidden />
      </div>
    );
  }

  return (
    <div className="relative w-full">
      <CreatorBrainMotionStyles />

      <div className="relative mx-auto w-full max-w-2xl space-y-8">
        {animateIntro && beat < 1 ? <TypingDots /> : null}

        {beat >= 1 ? (
          <AgentMessage animate={animateIntro}>
            <p className="text-[18px] font-semibold tracking-[-0.03em] text-text-primary">
              I&apos;m your Creator Brain.
            </p>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed">
              Drop your TikTok once. I&apos;ll learn from 10 of your videos, distill your rules,
              then you can teach me 10 more whenever you want.
            </p>
          </AgentMessage>
        ) : null}

        {beat >= 2 ? (
          <AgentMessage animate={animateIntro}>
            <p>I&apos;ll pull these from your content:</p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              {SECTION_ORDER.map((key, index) => {
                const meta = SECTION_META[key];
                const Icon = meta.icon;
                return (
                  <span
                    key={key}
                    className={`inline-flex items-center gap-1.5 rounded-full border border-border-soft/80 bg-surface/70 px-2.5 py-1.5 text-[12px] text-text-secondary transition hover:border-primary/30 hover:text-text-primary ${
                      animateIntro ? "creator-brain-chip" : ""
                    }`}
                    style={animateIntro ? { animationDelay: `${index * 55}ms` } : undefined}
                    title={meta.blurb}
                  >
                    <Icon size={12} className="text-primary" />
                    {meta.label}
                  </span>
                );
              })}
            </div>
          </AgentMessage>
        ) : null}

        {beat >= 3 ? (
          <AgentMessage animate={animateIntro}>
            <p className="font-medium text-text-primary">What&apos;s your TikTok?</p>
            <form
              className="mt-3.5 max-w-xl"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSubmit) onBuild();
              }}
            >
              <div className="creator-brain-input flex items-center gap-2 rounded-2xl border border-border-soft bg-surface p-1.5 transition duration-300">
                <div className="flex min-w-0 flex-1 items-center px-3">
                  <span className="text-[15px] text-text-muted">@</span>
                  <input
                    value={handle}
                    onChange={(e) => {
                      setHandle(e.target.value.replace(/^@/, ""));
                      setHandleTouched(true);
                    }}
                    placeholder="jesse_wilson7"
                    disabled={running || starting}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    className="w-full bg-transparent px-1.5 py-2.5 text-[15px] text-text-primary outline-none placeholder:text-text-muted/55 disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="creator-brain-cta inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition duration-200 hover:-translate-y-px hover:shadow-[0_12px_28px_-12px_rgba(255,90,20,0.75)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
                >
                  {starting ? (
                    <Loader2 className="animate-spin" size={15} />
                  ) : (
                    <Sparkles size={15} />
                  )}
                  {failed ? "Try again" : starting ? "Connecting…" : "Connect"}
                </button>
              </div>
            </form>

            {failed ? (
              <p className="mt-3 flex items-start gap-2 text-[13px] text-red-300">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                That build failed{brain?.error ? `: ${brain.error}` : ""}. Check the handle and try
                again.
              </p>
            ) : null}
            {error ? (
              <p className="mt-3 text-[13px] text-red-300">{error}</p>
            ) : null}

            <p className="mt-4 text-[13px] text-text-muted">
              No TikTok, or want to spell it out yourself?{" "}
              <button
                type="button"
                onClick={onWriteManually}
                className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 transition hover:underline"
              >
                <PencilLine size={13} />
                Write your training philosophy
              </button>
            </p>
            <p className="mt-2 text-[13px] text-text-muted">
              Debugging the pipeline?{" "}
              <button
                type="button"
                disabled={!canSubmit}
                onClick={onDebugOne}
                className="inline-flex items-center gap-1 font-semibold text-amber-300 underline-offset-2 transition hover:underline disabled:opacity-40"
              >
                <Bug size={13} />
                Scrape 1 video
              </button>
            </p>
          </AgentMessage>
        ) : null}
      </div>
    </div>
  );
}

function formatCaptionSample(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .trim();
}

const DEBUG_EVENT_LABELS: Record<string, string> = {
  build_started: "Build started",
  scrape_started: "Scraping TikTok profile",
  scrape_done: "Scrape finished",
  scrape_empty: "No videos found",
  no_new_videos: "No unread videos",
  transcribe_started: "Transcribing audio",
  transcribe_done: "Transcription finished",
  distill_started: "Distilling rules",
  distill_section_started: "Distilling section",
  distill_section_done: "Section distilled",
  distill_done: "Distill finished",
  build_done: "Build complete",
};

function sectionPreviewLabel(preview: CreatorBrainSectionPreview): string {
  const key = preview.section_key;
  if (key && key in SECTION_META) {
    return SECTION_META[key as SectionKey].title;
  }
  return preview.section_title || key || "Section";
}

function DebugRulesPanel({
  previews,
  batchAdded,
  batchRejected,
  sectionsTouched,
  running,
}: {
  previews: CreatorBrainSectionPreview[];
  batchAdded?: number;
  batchRejected?: number;
  sectionsTouched?: string[];
  running?: boolean;
}) {
  if (!previews.length) return null;

  const withNewRules = [...previews]
    .filter((section) => (section.added_points?.length ?? 0) > 0)
    .sort((a, b) => {
      const ai = SECTION_ORDER.indexOf(a.section_key as SectionKey);
      const bi = SECTION_ORDER.indexOf(b.section_key as SectionKey);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

  return (
    <div className="space-y-3 border-t border-border-soft/70 pt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
            New rules from this video
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-text-muted">
            Only rules this pass actually added.
            {running ? " Distill still running…" : ""}
          </p>
        </div>
        {typeof batchAdded === "number" ? (
          <span
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              batchAdded > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                : "border-border-soft/70 bg-black/20 text-text-muted"
            }`}
          >
            {batchAdded} new rule{batchAdded === 1 ? "" : "s"}
            {sectionsTouched?.length
              ? ` · ${sectionsTouched.length} section${
                  sectionsTouched.length === 1 ? "" : "s"
                }`
              : ""}
          </span>
        ) : null}
      </div>

      {withNewRules.length > 0 ? (
        <div className="space-y-2">
          {withNewRules.map((section) => {
            const key = section.section_key || sectionPreviewLabel(section);
            const added = section.added_points ?? [];
            const meta =
              section.section_key && section.section_key in SECTION_META
                ? SECTION_META[section.section_key as SectionKey]
                : null;
            const Icon = meta?.icon ?? Brain;
            return (
              <div
                key={key}
                className="rounded-xl border border-border-soft/70 bg-black/25 px-3.5 py-3"
              >
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-300">
                    <Icon size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-[13px] font-semibold text-text-primary">
                        {sectionPreviewLabel(section)}
                      </p>
                      <p className="text-[11px] text-text-muted">+{added.length}</p>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {added.map((point) => (
                        <li key={point} className="text-[13px] text-text-primary">
                          + {point}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[13px] leading-relaxed text-text-muted">
          {running
            ? "Waiting for sections that add new rules…"
            : "No new rules from this video."}
          {!running && typeof batchRejected === "number" && batchRejected > 0
            ? ` ${batchRejected} duplicate${batchRejected === 1 ? "" : "s"} rejected.`
            : ""}
        </p>
      )}
    </div>
  );
}

function DebugProcessPanel({ brain }: { brain: CreatorBrain | null }) {
  const stats = brain?.source_stats;
  const log = stats?.debug_log ?? [];
  const video = stats?.debug_video;
  const preview = stats?.last_section_preview;
  const stage = stats?.stage;
  const running = stage === "scraping" || stage === "transcribing" || stage === "distilling";

  if (!stats?.debug_mode) return null;

  return (
    <div className="creator-brain-debug-panel w-full space-y-4 rounded-2xl border border-amber-500/25 bg-amber-500/5 px-5 py-5 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-amber-300">
            <Bug size={13} />
            Scrape 1 debug
          </p>
          <p className="mt-1 text-[15px] font-semibold text-text-primary">
            {running ? stageLabel(brain) : stage === "done" ? "Pass finished" : "Debug pass"}
          </p>
          <p className="mt-1 text-[13px] text-text-secondary">
            Full pipeline for a single video so you can inspect scrape, transcript, and distill.
          </p>
        </div>
        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
          batch = {stats.batch_size ?? 1}
        </span>
      </div>

      <ol className="space-y-2 border-t border-border-soft/70 pt-3">
        {buildSteps(brain).map((step) => (
          <li key={step.key} className="flex items-start gap-3 py-1">
            <span
              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                step.active
                  ? "animate-pulse bg-amber-400"
                  : step.done
                    ? "bg-amber-400/80"
                    : "bg-border-soft"
              }`}
            />
            <div className="min-w-0">
              <p
                className={`text-[13px] font-semibold ${
                  step.active || step.done ? "text-text-primary" : "text-text-muted"
                }`}
              >
                {step.label}
              </p>
              <p className="text-[12px] text-text-muted">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {video ? (
        <div className="space-y-3 border-t border-border-soft/70 pt-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
            Video under test
          </p>
          <div className="rounded-xl border border-border-soft/70 bg-black/25 px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-muted">
              {video.id ? <span>id {video.id}</span> : null}
              {typeof video.play_count === "number" ? (
                <span>{video.play_count.toLocaleString()} plays</span>
              ) : null}
              {video.caption_chars ? <span>{video.caption_chars} caption chars</span> : null}
              {video.transcript_chars ? (
                <span>{video.transcript_chars} transcript chars</span>
              ) : null}
              {video.url ? (
                <a
                  href={video.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                >
                  Open on TikTok
                  <ExternalLink size={12} />
                </a>
              ) : null}
            </div>
            {video.caption ? (
              <div className="mt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Caption
                </p>
                <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-text-secondary">
                  {video.caption}
                </p>
              </div>
            ) : null}
            {video.transcript ? (
              <div className="mt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                  Transcript
                </p>
                <pre className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/30 px-3 py-2.5 font-sans text-[12.5px] leading-relaxed text-text-secondary">
                  {video.transcript}
                </pre>
              </div>
            ) : running && stage === "transcribing" ? (
              <p className="mt-3 flex items-center gap-2 text-[12px] text-text-muted">
                <Loader2 className="animate-spin" size={13} />
                Waiting for transcript…
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Rules across every brain section (tone, programming, never-recommends…). */}
      {stats.last_batch_section_previews?.length || preview ? (
        <DebugRulesPanel
          previews={
            stats.last_batch_section_previews?.length
              ? stats.last_batch_section_previews
              : preview
                ? [preview]
                : []
          }
          batchAdded={stats.last_batch_added_rules}
          batchRejected={stats.last_batch_rejected_duplicates}
          sectionsTouched={stats.last_batch_sections_touched}
          running={running && stage === "distilling"}
        />
      ) : null}

      {log.length ? (
        <div className="border-t border-border-soft/70 pt-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
            Event log
          </p>
          <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
            {[...log].reverse().map((entry, index) => {
              const label =
                DEBUG_EVENT_LABELS[entry.event || ""] || entry.event || "event";
              const at = entry.at
                ? new Date(entry.at).toLocaleTimeString(undefined, {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })
                : "";
              const detail = entry.detail
                ? Object.entries(entry.detail)
                    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
                    .join(" · ")
                : "";
              return (
                <li
                  key={`${entry.at}-${entry.event}-${index}`}
                  className="rounded-lg border border-border-soft/50 bg-black/20 px-3 py-2"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[12.5px] font-semibold text-text-primary">{label}</p>
                    {at ? <p className="shrink-0 text-[11px] text-text-muted">{at}</p> : null}
                  </div>
                  {detail ? (
                    <p className="mt-0.5 break-all text-[11px] leading-snug text-text-muted">
                      {detail}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SyncProgressCard({ brain }: { brain: CreatorBrain | null }) {
  const steps = buildSteps(brain);
  const snippets = brain?.source_stats?.recent_snippets ?? [];
  const captions = brain?.source_stats?.captions ?? 0;
  const scraped = (brain?.source_stats?.scraped_samples ?? [])
    .map(formatCaptionSample)
    .filter(Boolean);
  const debugMode = Boolean(brain?.source_stats?.debug_mode);

  if (debugMode) {
    return <DebugProcessPanel brain={brain} />;
  }

  return (
    <div className="space-y-4 rounded-2xl border border-primary/20 bg-primary/4 px-5 py-5 sm:px-6 sm:py-6">
      <div className="flex items-start gap-3">
        <AgentOrb busy />
        <div className="min-w-0 flex-1 pt-1">
          <p className="text-[15px] font-semibold text-text-primary">{stageLabel(brain)}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Learning from up to {brain?.batch_size ?? 10} videos in this pass.
          </p>
        </div>
      </div>

      <ol className="space-y-2.5">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-3 px-0.5 py-1.5">
            <span
              className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                step.active
                  ? "animate-pulse bg-primary"
                  : step.done
                    ? "bg-primary/70"
                    : "bg-border-soft"
              }`}
            />
            <div className="min-w-0">
              <p
                className={`text-[13px] font-semibold ${
                  step.active || step.done ? "text-text-primary" : "text-text-muted"
                }`}
              >
                {step.label}
              </p>
              <p className="text-[12px] text-text-muted">{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {scraped.length ? (
        <div className="border-t border-border-soft/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
              Reading now
            </p>
            <p className="text-[11px] text-text-muted">
              {captions} caption{captions === 1 ? "" : "s"}
              {brain?.source_stats?.transcribed
                ? ` · ${brain.source_stats.transcribed} transcribed`
                : ""}
            </p>
          </div>
          <ul className="mt-2.5 max-h-44 space-y-2 overflow-y-auto">
            {scraped.map((caption, index) => (
              <li
                key={`${index}-${caption.slice(0, 24)}`}
                className="rounded-xl border border-border-soft/60 bg-black/20 px-3 py-2.5"
              >
                <p className="line-clamp-2 text-[13px] leading-relaxed text-text-secondary">
                  <span className="text-text-muted">&ldquo;</span>
                  {caption}
                  <span className="text-text-muted">&rdquo;</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : captions || snippets.length ? (
        <div className="border-t border-border-soft/70 pt-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
            Latest from TikTok
          </p>
          {captions ? (
            <p className="mt-1.5 text-[12px] text-text-secondary">
              {captions} captions collected
              {brain?.source_stats?.transcribed
                ? ` · ${brain.source_stats.transcribed} transcripts ready`
                : ""}
            </p>
          ) : null}
          {snippets.length ? (
            <div className="mt-2 space-y-1.5">
              {snippets.slice(-2).map((snippet) => {
                const text = formatCaptionSample(snippet);
                if (!text) return null;
                return (
                  <p
                    key={snippet}
                    className="line-clamp-2 text-[13px] italic leading-relaxed text-text-secondary"
                  >
                    &ldquo;{text}&rdquo;
                  </p>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function BuildingPhase({ brain }: { brain: CreatorBrain | null }) {
  return (
    <div className="relative w-full space-y-6 py-4 sm:py-5">
      <CreatorBrainMotionStyles />
      <div className="relative mx-auto w-full max-w-2xl space-y-6">
        <AgentMessage busy>
          <p className="text-[18px] font-semibold tracking-[-0.03em] text-text-primary">
            On it{brain?.source_handle ? ` (@${brain.source_handle})` : ""}.
          </p>
          <p className="mt-2">
            I&apos;m reading up to {brain?.batch_size ?? 10} videos now. Hang tight. When this
            batch finishes, you can teach me 10 more.
          </p>
        </AgentMessage>
        <div className="creator-brain-msg" style={{ animationDelay: "180ms" }}>
          <SyncProgressCard brain={brain} />
        </div>
      </div>
    </div>
  );
}

function SectionDetail({
  sectionKey,
  section,
  onSave,
}: {
  sectionKey: SectionKey;
  section: CreatorBrainSection;
  onSave: (key: SectionKey, input: { summary: string; points: string[] }) => Promise<void>;
}) {
  const [showEvidence, setShowEvidence] = useState(false);

  const manualPoints = useMemo(() => section.manual_points ?? [], [section.manual_points]);
  const manualSummary = section.manual_summary ?? "";

  const [draftPoints, setDraftPoints] = useState<string[]>(manualPoints);
  const [draftSummary, setDraftSummary] = useState(manualSummary);
  const [newPoint, setNewPoint] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // No prop-sync effect needed: the parent keys this component by section, so
  // switching sections remounts it, and after a save the refreshed props match
  // the draft, which clears `dirty` on its own.

  // Rules the distillation found, minus anything the coach also wrote, so the
  // two lists never show the same rule twice. Prefer structured `rules` (with
  // linked videos) and fall back to plain `points` for older brains.
  const distilled = useMemo(() => {
    const mine = new Set(manualPoints.map((p) => p.trim().toLowerCase()));
    const structured = Array.isArray(section.rules) ? section.rules : [];
    if (structured.length) {
      return structured.filter((rule) => !mine.has((rule.text || "").trim().toLowerCase()));
    }
    return section.points
      .filter((p) => !mine.has(p.trim().toLowerCase()))
      .map((text) => ({ text, sources: [] as { video_id: string; url: string; quote?: string | null }[] }));
  }, [manualPoints, section.points, section.rules]);

  const dirty =
    draftSummary.trim() !== manualSummary.trim() ||
    draftPoints.length !== manualPoints.length ||
    draftPoints.some((p, i) => p !== manualPoints[i]);

  const addPoint = () => {
    const text = newPoint.trim();
    if (!text) return;
    setDraftPoints((prev) => [...prev, text]);
    setNewPoint("");
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(sectionKey, { summary: draftSummary, points: draftPoints });
    } catch (e) {
      setSaveError(e instanceof CoachingApiError ? e.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
        <div>
          <h3 className="text-[18px] font-bold text-text-primary">{section.title}</h3>
          {section.summary ? (
            <p className="mt-1 max-w-2xl text-[14px] leading-relaxed text-text-secondary">
              {section.summary}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {section.has_manual ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-2.5 py-1 text-[11px] font-semibold text-primary-soft-text">
              <PencilLine size={12} />
              Yours
            </span>
          ) : null}
          <ConfidenceBadge level={section.confidence} />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {distilled.length ? (
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
              Rules we extracted
            </p>
            <ol className="mt-3 space-y-4">
              {distilled.map((rule, index) => {
                const sources = (rule.sources || []).filter((s) => s.url || s.video_id);
                return (
                  <li
                    key={`${rule.text}-${index}`}
                    className="flex gap-3 text-[14px] leading-snug text-text-primary"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-bold text-text-muted">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <p>{rule.text}</p>
                      {sources.length ? (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {sources.map((source) => {
                            const href =
                              source.url ||
                              (source.video_id
                                ? `https://www.tiktok.com/video/${source.video_id}`
                                : "");
                            if (!href) return null;
                            const label = source.video_id
                              ? `Video · ${source.video_id.slice(-6)}`
                              : "Source video";
                            return (
                              <a
                                key={`${href}-${label}`}
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                title={source.quote || undefined}
                                className="inline-flex items-center gap-1 rounded-full border border-border-soft bg-surface-muted/60 px-2.5 py-1 text-[11px] font-semibold text-primary transition hover:border-primary/40 hover:bg-primary/10"
                              >
                                {label}
                              </a>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="mt-1.5 text-[11px] text-text-muted">
                          No linked video yet — re-run Learn more to cite sources.
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border-soft bg-surface-muted/40 px-4 py-6 text-center text-[13px] text-text-muted">
            Nothing distilled for this area yet. Write the rules yourself below, or hit Learn 10
            more to pull in more of your content.
          </p>
        )}

        <ManualSectionEditor
          addPoint={addPoint}
          dirty={dirty}
          draftPoints={draftPoints}
          draftSummary={draftSummary}
          exercisePicker={sectionKey === "exercise_preferences"}
          newPoint={newPoint}
          onSave={() => void save()}
          placeholder={SECTION_META[sectionKey].placeholder}
          removePoint={(index) =>
            setDraftPoints((prev) => prev.filter((_, i) => i !== index))
          }
          saveError={saveError}
          saving={saving}
          setDraftSummary={setDraftSummary}
          setNewPoint={setNewPoint}
        />

        {section.evidence.length ? (
          <div className="mt-6 border-t border-border-soft pt-4">
            <button
              type="button"
              onClick={() => setShowEvidence((open) => !open)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
            >
              <span>Source quotes ({section.evidence.length})</span>
              <ChevronDown
                size={16}
                className={`shrink-0 transition ${showEvidence ? "rotate-180" : ""}`}
              />
            </button>
            {showEvidence ? (
              <div className="mt-2 space-y-2">
                {section.evidence.map((quote) => (
                  <p
                    key={quote}
                    className="rounded-xl border border-border-soft bg-surface-muted/50 px-3.5 py-2.5 text-[13px] italic leading-relaxed text-text-muted"
                  >
                    &ldquo;{quote}&rdquo;
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Coach-authored rules for one section.
 *
 * These are stored apart from the distilled output and merged in on read, so
 * what the coach writes here survives every later TikTok rebuild and reaches
 * the same agents the distilled rules do.
 */
function ManualSectionEditor({
  addPoint,
  dirty,
  draftPoints,
  draftSummary,
  exercisePicker = false,
  newPoint,
  onSave,
  placeholder,
  removePoint,
  saveError,
  saving,
  setDraftSummary,
  setNewPoint,
}: {
  addPoint: () => void;
  dirty: boolean;
  draftPoints: string[];
  draftSummary: string;
  exercisePicker?: boolean;
  newPoint: string;
  onSave: () => void;
  placeholder: string;
  removePoint: (index: number) => void;
  saveError: string | null;
  saving: boolean;
  setDraftSummary: (value: string) => void;
  setNewPoint: (value: string) => void;
}) {
  const inputPlaceholder = placeholder;
  const inputClassName =
    "w-full rounded-lg border border-border-soft bg-surface px-3 py-2 text-[14px] text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/50 disabled:opacity-60";

  return (
    <div className="mt-6 rounded-xl border border-border-soft bg-surface-muted/30 p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-text-muted">
          <PencilLine size={13} />
          Your own rules
        </p>
        {dirty ? (
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-bold text-white transition hover:bg-primary-bright disabled:opacity-60"
          >
            {saving ? <Loader2 className="animate-spin" size={13} /> : null}
            Save
          </button>
        ) : null}
      </div>

      <p className="mt-1 text-[12px] leading-relaxed text-text-muted">
        Written by you, kept through every rebuild, and used by your agents alongside anything
        learned from your content.
      </p>

      {draftPoints.length ? (
        <ul className="mt-3 space-y-2">
          {draftPoints.map((point, index) => (
            <li
              key={`${point}-${index}`}
              className="flex items-start gap-2 rounded-lg border border-border-soft bg-surface px-3 py-2"
            >
              <span className="flex-1 text-[14px] leading-snug text-text-primary">{point}</span>
              <button
                type="button"
                aria-label={`Remove rule: ${point}`}
                onClick={() => removePoint(index)}
                className="shrink-0 rounded p-0.5 text-text-muted transition hover:text-text-primary"
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex gap-2">
        {exercisePicker ? (
          <ExerciseCombobox
            value={newPoint}
            wrapperClassName="flex-1"
            placeholder={inputPlaceholder}
            className={inputClassName}
            onChangeText={setNewPoint}
            onSelectExercise={(ex) => setNewPoint(ex.name)}
            onSubmit={addPoint}
          />
        ) : (
          <input
            value={newPoint}
            placeholder={inputPlaceholder}
            className={`flex-1 ${inputClassName}`}
            onChange={(e) => setNewPoint(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addPoint();
              }
            }}
          />
        )}
        <button
          type="button"
          onClick={addPoint}
          disabled={!newPoint.trim()}
          aria-label="Add rule"
          className="shrink-0 rounded-lg border border-border-soft px-3 text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-40"
        >
          <Plus size={16} />
        </button>
      </div>

      <textarea
        value={draftSummary}
        onChange={(e) => setDraftSummary(e.target.value)}
        rows={2}
        maxLength={500}
        placeholder="Optional: a sentence in your own words that sums this area up (replaces the distilled summary)."
        className="mt-2 w-full resize-none rounded-lg border border-border-soft bg-surface px-3 py-2 text-[13px] leading-relaxed text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/50"
      />

      {saveError ? <p className="mt-2 text-[12px] text-red-400">{saveError}</p> : null}
    </div>
  );
}

function ActivePhase({
  entries,
  brain,
  stillBuilding = false,
  learningMore = false,
  debugging = false,
  onLearnMore,
  onDebugOne,
  onSaveSection,
}: {
  entries: { key: SectionKey; section: CreatorBrainSection }[];
  brain: CreatorBrain;
  stillBuilding?: boolean;
  learningMore?: boolean;
  /** Scrape-1 pass in flight — animate that button, not Learn more. */
  debugging?: boolean;
  onLearnMore?: () => void;
  onDebugOne?: () => void;
  onSaveSection: (
    key: SectionKey,
    input: { summary: string; points: string[] },
  ) => Promise<void>;
}) {
  const sectionsDone = brain.source_stats?.sections_done ?? 0;
  const distilling = brain.source_stats?.stage === "distilling";
  const batchSize = brain.batch_size ?? 10;
  const defaultKey =
    entries.find((entry, index) => {
      if (distilling && index === sectionsDone) return true;
      return entry.section.points.length > 0;
    })?.key ?? entries[0]?.key ?? SECTION_ORDER[0];
  const [activeKey, setActiveKey] = useState<SectionKey>(defaultKey);
  const prevSectionsDone = useRef(sectionsDone);

  useEffect(() => {
    if (sectionsDone > prevSectionsDone.current && distilling) {
      const nextKey = SECTION_ORDER[Math.min(sectionsDone, SECTION_ORDER.length - 1)];
      setActiveKey(nextKey);
    }
    prevSectionsDone.current = sectionsDone;
  }, [distilling, sectionsDone]);

  // Resolve the whole entry, not just the section: SectionDetail saves against
  // its key, so a fallback must carry the key it actually rendered.
  const activeEntry = entries.find((entry) => entry.key === activeKey) ?? entries[0];

  const filledCount = distilling
    ? sectionsDone
    : entries.filter((entry) => entry.section.points.length > 0).length;
  const totalIngested =
    brain.ingestion?.total_ingested ?? brain.source_stats?.total_ingested ?? 0;
  const lastSynced = brain.last_synced_at || brain.generated_at;
  const busy = stillBuilding || learningMore || debugging;
  const canLearnMore = Boolean(brain.can_learn_more ?? true) && !busy;
  const showDebugPanel =
    Boolean(brain.source_stats?.debug_mode) &&
    (stillBuilding || debugging || Boolean(brain.source_stats?.debug_log?.length));
  const scrapeBusy = debugging || (stillBuilding && Boolean(brain.source_stats?.debug_mode));
  const learnBusy = (stillBuilding || learningMore) && !scrapeBusy;

  return (
    <div className="w-full space-y-4">
      {stillBuilding ? <SyncProgressCard brain={brain} /> : null}
      {!stillBuilding && showDebugPanel ? <DebugProcessPanel brain={brain} /> : null}
      <div className="grid w-full grid-cols-1 gap-4 rounded-2xl border border-border-soft bg-surface px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)] sm:items-center sm:px-5">
        <div className="min-w-0 w-full space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-primary">I&apos;m live</p>
          {brain.source_handle ? (
            <p className="break-words text-[15px] font-semibold text-text-primary">
              @{brain.source_handle}
            </p>
          ) : null}
          <p className="text-[14px] font-semibold text-text-primary">
            {filledCount} of {entries.length} areas populated
            {lastSynced
              ? ` · Updated ${new Date(lastSynced).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}`
              : ""}
          </p>
          <p className="text-[12px] text-text-muted">
            {totalIngested ? `${totalIngested} posts ingested` : "Ready for your next batch"}
            {brain.source_stats?.transcribed ? ` · ${brain.source_stats.transcribed} transcripts` : ""}
          </p>
          <p className="text-[12px] text-text-secondary">
            I only learn when you ask. Each pass digests up to {batchSize} more videos.
          </p>
        </div>
        <div className="flex w-full min-w-0 flex-col items-stretch gap-2">
          {onLearnMore ? (
            <button
              type="button"
              onClick={onLearnMore}
              disabled={!canLearnMore}
              className="creator-brain-cta inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-[13px] font-semibold text-black transition duration-200 hover:-translate-y-px hover:shadow-[0_12px_28px_-12px_rgba(255,90,20,0.75)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
            >
              {learnBusy ? (
                <Loader2 className="animate-spin" size={15} />
              ) : (
                <Sparkles size={15} />
              )}
              {learnBusy ? "Learning…" : `Learn ${batchSize} more`}
            </button>
          ) : null}
          {onDebugOne ? (
            <button
              type="button"
              onClick={onDebugOne}
              disabled={!canLearnMore && !scrapeBusy}
              aria-busy={scrapeBusy}
              className={`creator-brain-debug-btn inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold transition disabled:cursor-not-allowed ${
                scrapeBusy
                  ? "creator-brain-debug-btn-busy border-amber-400/60 bg-amber-500/20 text-amber-100"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-200 hover:border-amber-500/55 hover:bg-amber-500/15 disabled:opacity-40"
              }`}
            >
              {scrapeBusy ? (
                <Loader2 className="animate-spin" size={15} />
              ) : (
                <Bug size={15} />
              )}
              {scrapeBusy ? "Scraping 1…" : "Scrape 1 video"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border-soft bg-surface">
        <div className="flex min-h-[min(68vh,640px)] flex-col lg:flex-row">
          <nav className="border-b border-border-soft lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
            <div className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible">
              {entries.map(({ key, section }, index) => {
                const meta = SECTION_META[key];
                const Icon = meta.icon;
                const selected = key === activeKey;
                const hasContent = section.points.length > 0;
                const isLearning = distilling && index === sectionsDone;
                const isPending = distilling && index > sectionsDone && !hasContent;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveKey(key)}
                    className={`flex min-w-[148px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition lg:min-w-0 lg:w-full ${
                      selected
                        ? "bg-primary/10 text-text-primary ring-1 ring-inset ring-primary/25"
                        : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                    }`}
                  >
                    <Icon size={15} className={selected ? "text-primary" : "text-text-muted"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold">{meta.label}</span>
                      <span className="block text-[11px] text-text-muted">
                        {isLearning
                          ? "Learning now…"
                          : hasContent
                            ? `${section.points.length} rules`
                            : isPending
                              ? "Queued"
                              : "Needs content"}
                      </span>
                    </span>
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        isLearning
                          ? "animate-pulse bg-primary"
                          : section.confidence === "high"
                            ? "bg-emerald-400"
                            : section.confidence === "medium"
                              ? "bg-amber-400"
                              : "bg-border-soft"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </nav>

          {activeEntry ? (
            <SectionDetail
              key={activeEntry.key}
              onSave={onSaveSection}
              section={activeEntry.section}
              sectionKey={activeEntry.key}
            />
          ) : null}
        </div>
      </div>

      <p className="text-[13px] leading-relaxed text-text-secondary">
        <span className="font-semibold text-text-primary">How I use this:</span> program AI,
        nutrition drafts, and reply suggestions read these rules — so FitFo coaches the way you
        actually coach.
      </p>
    </div>
  );
}

function DataPhase() {
  const [data, setData] = useState<CreatorBrainDataStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [debugging, setDebugging] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [announcePack, setAnnouncePack] = useState<CreatorBrainAnnounceDraftPack>({
    items: [],
    status: "idle",
  });

  const refresh = useCallback(async () => {
    try {
      const next = await getCreatorBrainData();
      setData(next);
      const pack = normalizeAnnounceDraftPack(next.announce_drafts);
      setAnnouncePack(pack);
      const announceBusy = pack.status === "queued" || pack.status === "running";
      if (!announceBusy) setDrafting(false);
      setError(null);
      return next;
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't load data status.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const announceBusy =
    announcePack.status === "queued" || announcePack.status === "running";

  useEffect(() => {
    if (!data?.running && !data?.enabled && !debugging && !announceBusy) return;
    const id = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(id);
  }, [data?.enabled, data?.running, debugging, announceBusy, refresh]);

  const toggleCron = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const next = await toggleCreatorBrainDataCron(enabled);
      setData(next);
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't update cron.");
    } finally {
      setBusy(false);
    }
  };

  const runPass = async (options?: { dryRun?: boolean; limit?: number; debug?: boolean }) => {
    const dryRun = Boolean(options?.dryRun);
    const debug = Boolean(options?.debug);
    setBusy(true);
    if (dryRun) setPreviewing(true);
    if (debug) setDebugging(true);
    setError(null);
    try {
      const res = await runCreatorBrainDataPass({
        limit: options?.limit ?? (dryRun ? 5 : undefined),
        dryRun,
      });
      if (dryRun && res.result) setPreview(res.result);
      else setPreview(null);
      // Poll until the queued pass finishes so URL history refreshes in place.
      let next = await refresh();
      for (let i = 0; i < 45 && next?.running; i += 1) {
        await new Promise((r) => window.setTimeout(r, 2000));
        next = await refresh();
      }
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't run data pass.");
    } finally {
      setBusy(false);
      setPreviewing(false);
      setDebugging(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-10 text-[14px] text-text-muted">
        <Loader2 className="animate-spin" size={16} />
        Loading scrape data…
      </div>
    );
  }

  const daily = data?.daily;
  const cursor = data?.cursor;
  const cap = daily?.daily_cap ?? 100;
  const scrapedToday = daily?.scraped_today ?? 0;
  const remaining = daily?.remaining_today ?? cap;
  const pct = Math.min(100, Math.round((scrapedToday / Math.max(cap, 1)) * 100));

  return (
    <div className="w-full space-y-5">
      <div className="rounded-2xl border border-border-soft bg-surface px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-primary">
              <Database size={13} />
              Data
            </p>
            <h2 className="mt-1 text-[18px] font-bold text-text-primary">
              TikTok scrape pipeline
            </h2>
            <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-text-secondary">
              Same pattern as VC outreach: debug 1 video end-to-end, then the cron keeps going from
              the last scraped URL up to {cap}/day automatically for every connected handle.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || Boolean(data?.enabled)}
            onClick={() => void toggleCron(true)}
            title="Creator scrape cron runs automatically when a TikTok handle is connected."
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-semibold transition disabled:opacity-50 ${
              data?.enabled
                ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border border-border-soft bg-surface-muted text-text-secondary"
            }`}
          >
            {busy ? <Loader2 className="animate-spin" size={14} /> : null}
            {data?.enabled ? "Cron on" : "Turn cron on"}
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border-soft bg-surface-muted/40 px-3.5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Today
            </p>
            <p className="mt-1 text-[20px] font-bold text-text-primary">
              {scrapedToday}
              <span className="text-[13px] font-semibold text-text-muted"> / {cap}</span>
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border-soft">
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] text-text-muted">{remaining} remaining today</p>
          </div>
          <div className="rounded-xl border border-border-soft bg-surface-muted/40 px-3.5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Cursor
            </p>
            <p className="mt-1 text-[13px] font-semibold text-text-primary">
              start {cursor?.start_index ?? 0} → end {cursor?.end_index ?? 0}
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              next index {cursor?.next_index ?? 0}
            </p>
            {cursor?.last_url ? (
              <a
                href={cursor.last_url}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 truncate text-[11px] font-semibold text-primary hover:underline"
              >
                Last URL
                <ExternalLink size={11} />
              </a>
            ) : (
              <p className="mt-2 text-[11px] text-text-muted">No videos scraped yet</p>
            )}
          </div>
          <div className="rounded-xl border border-border-soft bg-surface-muted/40 px-3.5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Status
            </p>
            <p className="mt-1 text-[13px] font-semibold text-text-primary">
              {data?.running ? "Running…" : data?.note || "Idle"}
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              {data?.url_history_count ?? 0} URLs in history
              {data?.handle ? ` · @${data.handle}` : ""}
            </p>
            <p className="mt-1 text-[12px] text-text-muted">
              lifetime scraped {data?.scraped_total ?? 0}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runPass({ limit: 1, debug: true })}
            aria-busy={debugging}
            className={`creator-brain-debug-btn inline-flex flex-1 items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold transition disabled:opacity-40 sm:flex-none ${
              debugging
                ? "creator-brain-debug-btn-busy border-amber-400/60 bg-amber-500/20 text-amber-100"
                : "border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15"
            }`}
          >
            {debugging ? <Loader2 className="animate-spin" size={14} /> : <Bug size={14} />}
            {debugging ? "Scraping 1…" : "Debug scrape 1"}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-busy={previewing}
            onClick={() => void runPass({ dryRun: true, limit: 5 })}
            className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold transition disabled:opacity-40 ${
              previewing
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border-soft text-text-secondary hover:text-text-primary"
            }`}
          >
            {previewing ? <Loader2 className="animate-spin" size={14} /> : null}
            {previewing ? "Loading preview…" : "Preview next 5"}
          </button>
          <button
            type="button"
            disabled={busy || remaining <= 0}
            onClick={() => void runPass()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-3.5 py-2 text-[12px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-40"
          >
            {busy && !debugging && !previewing && !drafting ? (
              <Loader2 className="animate-spin" size={14} />
            ) : (
              <Sparkles size={14} />
            )}
            Run pass now
          </button>
          <button
            type="button"
            disabled={
              busy ||
              drafting ||
              announceBusy ||
              !(data?.recent_urls?.length || data?.cursor?.last_url)
            }
            onClick={() => {
              void (async () => {
                setBusy(true);
                setDrafting(true);
                setError(null);
                try {
                  const res = await generateCreatorBrainAnnounceDraft();
                  if (res.pack) setAnnouncePack(normalizeAnnounceDraftPack(res.pack));
                  else if (res.drafts?.length) {
                    setAnnouncePack({ items: res.drafts, status: "queued" });
                  }
                  await refresh();
                } catch (e) {
                  setDrafting(false);
                  setError(
                    e instanceof CoachingApiError
                      ? e.message
                      : "Couldn't queue announcement drafts.",
                  );
                } finally {
                  setBusy(false);
                }
              })();
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/10 px-3.5 py-2 text-[12px] font-semibold text-orange-200 transition hover:bg-orange-500/15 disabled:opacity-40"
          >
            {drafting || announceBusy ? (
              <Loader2 className="animate-spin" size={14} />
            ) : (
              <Megaphone size={14} />
            )}
            {drafting || announceBusy
              ? "Drafting in background…"
              : "Draft announcements (up to 3)"}
          </button>
        </div>
        {error ? <p className="mt-3 text-[13px] text-red-300">{error}</p> : null}
        {announceBusy || announcePack.status === "error" ? (
          <p className="mt-3 text-[12px] text-text-muted">
            Announce status: {announcePack.status}
            {announcePack.status_note ? ` · ${announcePack.status_note}` : ""}
          </p>
        ) : null}
      </div>

      {(announcePack.items?.length || 0) > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2 px-1">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-orange-300">
                Announcement drafts
              </p>
              <h3 className="mt-1 text-[16px] font-bold text-text-primary">
                {announcePack.items?.length || 0} video
                {(announcePack.items?.length || 0) === 1 ? "" : "s"} · not posted
              </h3>
              <p className="mt-1 text-[12px] text-text-muted">
                Auto-filled from scrape cron (async) · max 3
              </p>
            </div>
            <span className="rounded-full border border-border-soft px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-text-muted">
              published: false
            </span>
          </div>
          {(announcePack.items || []).map((announceDraft: CreatorBrainAnnounceDraft, idx) => (
            <div
              key={
                announceDraft.source_video?.video_id ||
                announceDraft.source_video?.url ||
                `draft-${idx}`
              }
              className="space-y-4 rounded-2xl border border-orange-500/25 bg-surface px-5 py-5 sm:px-6"
            >
              <div>
                <p className="text-[12px] font-semibold text-text-secondary">
                  Draft {idx + 1}
                  {announceDraft.source_video?.video_id
                    ? ` · ${announceDraft.source_video.video_id}`
                    : ""}
                  {announceDraft.generated_at
                    ? ` · ${new Date(announceDraft.generated_at).toLocaleString()}`
                    : ""}
                </p>
                {announceDraft.source_video?.url ? (
                  <a
                    href={announceDraft.source_video.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[12px] text-orange-300 hover:underline"
                  >
                    Source TikTok <ExternalLink size={12} />
                  </a>
                ) : null}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Component: CreatorPageAnnouncement
                  </p>
                  <CreatorPageAnnouncementPreview
                    responseBody={announceDraft.creator_page?.responseBody}
                  />
                </div>
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Component: ChatAnnouncement
                  </p>
                  <ChatAnnouncementPreview
                    responseBody={announceDraft.chat_announcement?.responseBody}
                  />
                </div>
              </div>

              <details className="rounded-xl border border-border-soft bg-black/20 px-3 py-2">
                <summary className="cursor-pointer text-[12px] font-semibold text-text-secondary">
                  Raw JSON (copy into Feed / Announcements when ready)
                </summary>
                <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-text-muted">
                  {JSON.stringify(announceDraft, null, 2)}
                </pre>
              </details>
            </div>
          ))}
        </div>
      ) : null}

      {preview ? (
        <div className="rounded-2xl border border-border-soft bg-surface px-5 py-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
            Dry-run preview
          </p>
          <p className="mt-1 text-[13px] text-text-secondary">
            start {String(preview.start_index)} → end {String(preview.end_index)} · next{" "}
            {String(preview.next_index)} · planned {String(preview.planned)}
          </p>
          <ul className="mt-3 space-y-2">
            {((preview.sample as Array<Record<string, unknown>>) || []).map((row) => (
              <li
                key={String(row.url)}
                className="rounded-xl border border-border-soft/70 bg-black/20 px-3 py-2 text-[12px] text-text-secondary"
              >
                <span className="font-semibold text-text-primary">#{String(row.index)}</span>{" "}
                {String(row.caption || row.url)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="rounded-2xl border border-border-soft bg-surface px-5 py-4">
        <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
          Scraped URL history
        </p>
        {data?.recent_urls?.length ? (
          <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
            {data.recent_urls.map((row) => (
              <li
                key={row.url}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border-soft/60 bg-surface-muted/30 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 truncate text-[13px] font-semibold text-primary hover:underline"
                  >
                    {row.video_id || row.url}
                    <ExternalLink size={12} />
                  </a>
                  <p className="mt-0.5 text-[11px] text-text-muted">
                    {row.source || "cron"}
                    {row.status ? ` · ${row.status}` : ""}
                    {row.transcript_chars ? ` · ${row.transcript_chars} transcript chars` : ""}
                    {row.scraped_at
                      ? ` · ${new Date(row.scraped_at).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}`
                      : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[13px] text-text-muted">
            No URLs yet. If Brain already learned videos, refresh this tab. Otherwise run Debug
            scrape 1 — the cron runs automatically every 30 minutes.
          </p>
        )}
      </div>
    </div>
  );
}

type CreatorBrainTab = "brain" | "voice" | "data";

export function CreatorBrainPanel() {
  const [state, setState] = useState<CreatorBrainState | null>(null);
  const [loading, setLoading] = useState(true);
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [starting, setStarting] = useState(false);
  /** True from Scrape-1 click until that debug pass finishes. */
  const [debugPass, setDebugPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<CreatorBrainTab>("brain");
  const pollTimer = useRef<number | null>(null);

  const brain = state?.brain ?? null;
  const syncing = brainIsSyncing(brain);
  const running = brain?.status === "running";
  const debugging =
    debugPass || (syncing && Boolean(brain?.source_stats?.debug_mode));

  const load = useCallback(async () => {
    try {
      const next = await getCreatorBrain();
      setState(next);
      setError(null);
      return next;
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't load Brain.");
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (handleTouched || !state) return;
    const suggested = state.brain?.source_handle || state.default_handle || "";
    if (suggested) setHandle(suggested);
  }, [handleTouched, state]);

  useEffect(() => {
    if (!syncing) return;
    pollTimer.current = window.setInterval(() => void load(), POLL_MS);
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
    };
  }, [load, syncing]);

  useEffect(() => {
    if (!syncing && !starting) {
      setDebugPass(false);
    }
  }, [starting, syncing]);

  const startBuild = async (options?: { batchSize?: number; debug?: boolean }) => {
    if (starting || running) return;
    setStarting(true);
    setDebugPass(Boolean(options?.debug));
    setError(null);
    try {
      const next = await buildCreatorBrain(
        handle || brain?.source_handle || undefined,
        options,
      );
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Couldn't start the build.");
      setDebugPass(false);
    } finally {
      setStarting(false);
    }
  };

  // Authoring mode: lets a coach write their philosophy without ever connecting
  // TikTok. Stays on by itself once they've saved something.
  const [manualRequested, setManualRequested] = useState(false);
  const manualMode = manualRequested || Boolean(brain?.has_manual_sections);

  const saveSection = useCallback(
    async (key: SectionKey, input: { summary: string; points: string[] }) => {
      const next = await saveCreatorBrainSection(key, input);
      setState((prev) => ({ ...(prev ?? { enabled: true }), ...next }));
    },
    [],
  );

  const entries = useMemo(() => {
    const sections = brain?.sections ?? null;
    if (!sections) {
      // Nothing distilled yet — offer every section as a blank canvas so the
      // coach can write their own rules first.
      return manualMode
        ? SECTION_ORDER.map((key) => ({ key, section: emptySection(key) }))
        : [];
    }
    return SECTION_ORDER.map((key) => {
      const section = sections[key];
      if (!section) return null;
      return { key, section };
    }).filter(Boolean) as { key: SectionKey; section: CreatorBrainSection }[];
  }, [brain?.sections, manualMode]);

  const showPartialBrain = syncing && hasSectionContent(brain);
  const authoring = manualMode && !syncing && entries.length > 0;
  const flowPhase: FlowPhase = syncing
    ? "building"
    : brainIsLive(brain) || authoring
      ? "active"
      : "setup";
  const showBrainContent = brainIsLive(brain) || showPartialBrain || authoring;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[14px] text-text-muted">
        <Loader2 className="animate-spin" size={16} />
        Loading Brain…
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

  const brainTitle =
    flowPhase === "active"
      ? "Your coaching brain"
      : flowPhase === "building"
        ? "Learning how you coach"
        : "Meet your coaching agent";
  const pageTitle =
    tab === "voice" ? "Voice messages" : tab === "data" ? "Scrape data" : brainTitle;

  return (
    <div className="w-full space-y-6 px-1 py-2 sm:px-2 sm:py-3">
      <CreatorBrainMotionStyles />
      <header className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
          Creator Brain
        </p>
        <h1
          className="text-[22px] font-bold tracking-[-0.03em] text-text-primary sm:text-[26px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {pageTitle}
        </h1>
        <div
          className="flex items-center gap-1 border-b"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
          role="tablist"
          aria-label="Creator Brain sections"
        >
          {(
            [
              { key: "brain" as const, label: "Brain", icon: Brain },
              { key: "data" as const, label: "Data", icon: Database },
              { key: "voice" as const, label: "Voice", icon: Mic },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(key)}
                className="relative flex items-center gap-1.5 px-3.5 pb-2.5 pt-1 text-[13.5px] font-semibold transition"
                style={{ color: active ? "#f5f5f4" : "#71717a" }}
              >
                <Icon size={15} />
                {label}
                {active ? (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-primary" />
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      {tab === "brain" ? (
        <div
          className={
            flowPhase === "setup" || flowPhase === "building"
              ? "mx-auto w-full max-w-2xl space-y-8"
              : "w-full space-y-8"
          }
        >
          {flowPhase === "setup" ? (
            <SetupPhase
              brain={brain}
              error={error}
              handle={handle}
              onBuild={() => void startBuild()}
              onDebugOne={() => void startBuild({ debug: true, batchSize: 1 })}
              onWriteManually={() => setManualRequested(true)}
              running={running}
              setHandle={setHandle}
              setHandleTouched={setHandleTouched}
              starting={starting}
            />
          ) : null}

          {syncing && !showPartialBrain ? <BuildingPhase brain={brain} /> : null}

          {showBrainContent ? (
            <ActivePhase
              brain={brain ?? { status: "idle" }}
              entries={entries}
              learningMore={starting && !debugPass}
              debugging={debugging}
              onLearnMore={() => void startBuild()}
              onDebugOne={() => void startBuild({ debug: true, batchSize: 1 })}
              onSaveSection={saveSection}
              stillBuilding={syncing}
            />
          ) : null}
        </div>
      ) : null}

      {tab === "data" ? <DataPhase /> : null}

      {tab === "voice" ? (
        <section className="w-full space-y-5 rounded-2xl border border-border-soft bg-surface px-5 py-6 sm:px-8 sm:py-7">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Mic size={18} />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-[16px] font-bold tracking-tight text-text-primary">
                Clone your voice
              </h2>
              <p className="max-w-2xl text-[13px] leading-snug text-text-muted">
                Record a short sample so typed chat replies can send as audio in your tone.
              </p>
            </div>
          </div>
          <CoachVoiceSetupCard />
        </section>
      ) : null}
    </div>
  );
}
