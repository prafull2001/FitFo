"use client";

import { ChevronRight, ExternalLink, Link2, Share2, Users } from "lucide-react";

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

  const tasks = [
    {
      title: "Preview public profile",
      description: "See how clients will view your coaching page.",
      icon: ExternalLink,
      action: onPreviewProfile,
      href: profilePath,
    },
    {
      title: "Build or import first program",
      description: "Add workouts in Programs — onboarding only sets up your offer shell.",
      icon: ChevronRight,
      action: onBuildProgram,
    },
    {
      title: "Share profile link",
      description: profilePath
        ? `fitfo.app${profilePath}`
        : "Set your handle to get a shareable link.",
      icon: Link2,
      href: profilePath,
    },
    {
      title: "Invite first clients",
      description: "Send your Fit Check link or profile to your audience.",
      icon: Share2,
    },
  ];

  return (
    <section className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
      <div className="flex items-center gap-2">
        <Users size={18} className="text-primary" />
        <h2 className="text-sm font-semibold text-text-primary">Finish setting up</h2>
      </div>
      <p className="mt-1 text-[13px] text-text-muted">
        Your profile and offer are saved. Complete these next steps when you&apos;re ready.
      </p>
      <ul className="mt-4 space-y-2">
        {tasks.map((task) => {
          const Icon = task.icon;
          const inner = (
            <>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface text-primary">
                <Icon size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-text-primary">{task.title}</span>
                <span className="block text-[12px] text-text-muted">{task.description}</span>
              </span>
              <ChevronRight size={16} className="shrink-0 text-text-muted" />
            </>
          );

          if (task.action) {
            return (
              <li key={task.title}>
                <button
                  type="button"
                  onClick={task.action}
                  className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-surface px-3 py-3 text-left transition hover:border-primary/30"
                >
                  {inner}
                </button>
              </li>
            );
          }

          if (task.href) {
            return (
              <li key={task.title}>
                <a
                  href={task.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface px-3 py-3 transition hover:border-primary/30"
                >
                  {inner}
                </a>
              </li>
            );
          }

          return (
            <li
              key={task.title}
              className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface px-3 py-3 opacity-80"
            >
              {inner}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
