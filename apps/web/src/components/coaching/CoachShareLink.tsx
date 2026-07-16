"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";

import { SITE_URL } from "@/lib/siteUrls";

/** Display host without protocol/www for a cleaner "put this in your bio" link. */
function prettyHost(): string {
  return SITE_URL.replace(/^https?:\/\//, "").replace(/^www\./, "");
}

/**
 * "Your coaching link" card for the coach Profile screen. Shows the public
 * storefront URL (fitfo.app/<handle>) with copy-to-clipboard + open, so coaches
 * can drop it straight into their link-in-bio.
 */
export function CoachShareLink({ handle }: { handle: string }) {
  const [copied, setCopied] = useState(false);

  const clean = handle.trim().replace(/^@/, "");
  const fullUrl = `${SITE_URL.replace(/\/$/, "")}/${clean}`;
  const display = `${prettyHost()}/${clean}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked (insecure context / permissions) — select fallback.
      window.prompt("Copy your link:", fullUrl);
    }
  };

  if (!clean) {
    return (
      <section className="rounded-2xl border border-border-soft bg-surface px-6 py-5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
          Coaching link
        </p>
        <p className="mt-2 text-[13px] text-text-muted">
          Set a handle and save to get your shareable link (e.g.{" "}
          <span className="text-text-secondary">{prettyHost()}/your-handle</span>).
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-border-soft bg-surface px-6 py-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
            Coaching link
          </p>
          <p className="mt-1 truncate text-[15px] font-semibold text-text-primary">
            {display}
          </p>
          <p className="mt-1 text-[12.5px] text-text-muted">
            Put this in your bio — followers buy here, then train with you in the app.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={copy}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition ${
              copied
                ? "bg-primary/15 text-primary"
                : "bg-primary text-black hover:bg-primary-bright"
            }`}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy"}
          </button>
          <a
            href={fullUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-text-muted transition hover:bg-white/5 hover:text-text-primary"
            aria-label="Open your coaching page"
          >
            <ExternalLink size={15} />
          </a>
        </div>
      </div>
    </section>
  );
}
