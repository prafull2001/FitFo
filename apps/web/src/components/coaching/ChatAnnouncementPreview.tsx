"use client";

import { Megaphone } from "lucide-react";

export type ChatAnnouncementBody = {
  room_type?: string;
  content?: string;
  hooks?: string[];
  media_hint?: string | null;
};

/**
 * Preview of a Room chat announcement bubble (draft only — never auto-posts).
 * Visual language mirrors the mobile community Room (dark bubble + orange accent).
 */
export function ChatAnnouncementPreview({
  responseBody,
  authorName = "You",
}: {
  responseBody: ChatAnnouncementBody | null | undefined;
  authorName?: string;
}) {
  if (!responseBody) {
    return (
      <div className="rounded-2xl border border-dashed border-border-soft px-4 py-6 text-[13px] text-text-muted">
        No chat announcement draft yet.
      </div>
    );
  }

  const hooks = (responseBody.hooks || []).filter(Boolean);
  const initials = authorName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");

  return (
    <section className="rounded-2xl border border-orange-500/35 bg-[#121212] px-4 py-4">
      <div className="mb-3 flex items-center gap-2">
        <Megaphone size={14} className="text-orange-400" />
        <p className="text-[11px] font-bold uppercase tracking-wide text-orange-300">
          Chat · {responseBody.room_type || "announcement"}
        </p>
        <span className="ml-auto rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-zinc-400">
          DRAFT · not posted
        </span>
      </div>

      <div className="flex gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-500 text-[12px] font-bold text-black">
          {initials || "FF"}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-baseline gap-2">
            <span className="text-[13px] font-semibold text-white">{authorName}</span>
            <span className="text-[11px] text-zinc-500">Announcement</span>
          </div>
          <div className="rounded-2xl rounded-tl-md bg-[#2a2a2a] px-3.5 py-3">
            <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-zinc-100">
              {responseBody.content}
            </p>
          </div>
          {hooks.length ? (
            <ul className="mt-2 space-y-1">
              {hooks.map((hook) => (
                <li key={hook} className="text-[11px] font-medium text-zinc-500">
                  · {hook}
                </li>
              ))}
            </ul>
          ) : null}
          {responseBody.media_hint ? (
            <a
              href={responseBody.media_hint}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-block truncate text-[11px] font-semibold text-orange-400 hover:underline"
            >
              {responseBody.media_hint}
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
