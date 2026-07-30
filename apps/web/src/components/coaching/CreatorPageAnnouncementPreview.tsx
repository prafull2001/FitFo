"use client";

import { ExternalLink, Megaphone } from "lucide-react";

export type CreatorPageAnnouncementBody = {
  kind?: string;
  channel?: string;
  title?: string;
  body?: string;
  cta?: string;
  hooks?: string[];
  media_urls?: string[];
  hashtags?: string[];
};

/**
 * Preview of a Feed / creator-page announcement (draft only — never auto-posts).
 */
export function CreatorPageAnnouncementPreview({
  responseBody,
}: {
  responseBody: CreatorPageAnnouncementBody | null | undefined;
}) {
  if (!responseBody) {
    return (
      <div className="rounded-2xl border border-dashed border-border-soft px-4 py-6 text-[13px] text-text-muted">
        No creator-page draft yet.
      </div>
    );
  }

  const media = (responseBody.media_urls || []).filter(Boolean);
  const hooks = (responseBody.hooks || []).filter(Boolean);
  const tags = (responseBody.hashtags || []).filter(Boolean);

  return (
    <article className="overflow-hidden rounded-2xl border border-amber-500/30 bg-gradient-to-b from-amber-500/10 to-surface">
      <header className="flex items-center gap-2 border-b border-border-soft/70 px-4 py-3">
        <Megaphone size={14} className="text-amber-300" />
        <p className="text-[11px] font-bold uppercase tracking-wide text-amber-200">
          Creator page · {responseBody.kind || "announcement"}
        </p>
        <span className="ml-auto rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-semibold text-text-muted">
          DRAFT · not posted
        </span>
      </header>
      <div className="space-y-3 px-4 py-4">
        <h3 className="text-[18px] font-black leading-snug tracking-tight text-text-primary">
          {responseBody.title || "Untitled"}
        </h3>
        <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-text-secondary">
          {responseBody.body}
        </p>
        {responseBody.cta ? (
          <p className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-[13px] font-semibold text-primary">
            {responseBody.cta}
          </p>
        ) : null}
        {hooks.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {hooks.map((hook) => (
              <li
                key={hook}
                className="rounded-full border border-border-soft bg-black/25 px-2.5 py-1 text-[11px] font-semibold text-text-secondary"
              >
                {hook}
              </li>
            ))}
          </ul>
        ) : null}
        {tags.length ? (
          <p className="text-[12px] font-semibold text-text-muted">{tags.join(" ")}</p>
        ) : null}
        {media.map((url) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-primary hover:underline"
          >
            Source video
            <ExternalLink size={12} />
          </a>
        ))}
      </div>
    </article>
  );
}
