"use client";

import { ArrowRight, Dumbbell, ExternalLink } from "lucide-react";

export function CoachSetupTasks({
  handle,
  onBuildProgram,
  onPreviewProfile,
}: {
  handle?: string | null;
  onBuildProgram: () => void;
  onPreviewProfile?: () => void;
}) {
  const profilePath = handle ? `/coach/${handle.replace(/^@/, "")}` : null;

  return (
    <section className="rounded-2xl border border-primary/25 bg-primary/5 p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Dumbbell size={20} />
        </span>
        <div>
          <h2 className="text-base font-semibold text-text-primary">Create your first program</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Your coach profile and offer are saved. Before you can begin coaching, you need at
            least one program plan — clients discover you in the Fitfo mobile app and train from
            the workouts you build here.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onBuildProgram}
        className="group mt-5 flex w-full items-center justify-center gap-2 rounded-[14px] bg-primary px-5 py-3.5 text-[15px] font-bold text-black transition hover:bg-primary-bright"
      >
        Create program now
        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
      </button>

      <p className="mt-3 text-center text-[12px] text-text-muted">
        Required before coaching — add exercises, sets, and weeks in Programs.
      </p>

      {profilePath ? (
        <div className="mt-4 flex justify-center border-t border-border-soft/60 pt-4">
          <a
            href={profilePath}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-text-secondary transition hover:text-primary"
          >
            <ExternalLink size={14} />
            Preview public profile
          </a>
        </div>
      ) : onPreviewProfile ? (
        <div className="mt-4 flex justify-center border-t border-border-soft/60 pt-4">
          <button
            type="button"
            onClick={onPreviewProfile}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-text-secondary transition hover:text-primary"
          >
            <ExternalLink size={14} />
            Preview public profile
          </button>
        </div>
      ) : null}
    </section>
  );
}
