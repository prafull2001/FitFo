"use client";

import { isHttpsUrl, isPosthogEmbedUrl } from "@/lib/embedUrl";

export function AnalyticsEmbedPanel({
  title,
  subtitle,
  embedUrl,
  openUrl,
  emptyBody,
  hostLabel,
  minHeightClass = "min-h-[min(70vh,720px)]",
}: {
  title: string;
  subtitle: string;
  embedUrl: string | null;
  openUrl: string | null;
  emptyBody: React.ReactNode;
  hostLabel: string;
  minHeightClass?: string;
}) {
  return (
    <section
      className={`flex ${minHeightClass} flex-col overflow-hidden rounded-2xl border border-border bg-surface`}
    >
      <div className="border-b border-border-soft bg-surface-muted/60 px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              className="text-lg font-bold text-text-primary sm:text-xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {title}
            </h2>
            <p className="mt-1 text-sm text-text-secondary">{subtitle}</p>
          </div>
          {openUrl && isHttpsUrl(openUrl) ? (
            <a
              href={openUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="shrink-0 rounded-full border border-border-soft bg-surface-raised px-4 py-2 text-xs font-semibold text-text-primary transition-colors hover:border-primary/40 hover:text-primary"
            >
              Open in {hostLabel}
            </a>
          ) : null}
        </div>
      </div>
      <div className="relative min-h-0 flex-1 bg-black/40">
        {embedUrl ? (
          <iframe
            title={title}
            src={embedUrl}
            className="absolute inset-0 h-full w-full border-0"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            {emptyBody}
          </div>
        )}
      </div>
    </section>
  );
}

export function resolvePosthogEmbedUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_POSTHOG_DASHBOARD_EMBED_URL?.trim() ?? "";
  return isHttpsUrl(raw) && isPosthogEmbedUrl(raw) ? raw : null;
}

export function resolveShotEmbedUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_SHOT_DASHBOARD_EMBED_URL?.trim() ?? "";
  return isHttpsUrl(raw) ? raw : null;
}
